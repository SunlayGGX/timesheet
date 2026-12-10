// Employer-side HTTPS API. Employee apps sync their weeks here, authenticated by their connection code.
// The code also carries the fingerprint of the employer's own certificate: employees talk only to that server.
const https = require('node:https');
const tls = require('node:tls');
const crypto = require('node:crypto');
const L = require('./src/logic');

const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const findEmployee = (data, header) => {
  const token = /^Bearer (\S+)$/.exec(header || '')?.[1];
  return token && data.employees.find(e => crypto.timingSafeEqual(sha(e.token), sha(token)));
};
const fail = (status, message) => Object.assign(new Error(message), { status });

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > 1e6) { reject(fail(413, 'Request too large')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => {
      try { const s = Buffer.concat(chunks).toString(); resolve(s ? JSON.parse(s) : {}); }
      catch { reject(fail(400, 'Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

const snapshot = (db, emp) => {
  const { id, name, contractHours, workingDays = 5, startWeek } = emp;
  return { employee: { id, name, contractHours, workingDays, startWeek }, weeks: db.data.weeks[emp.id] ?? {} };
};

function createServer(db, { key, cert }, onChange = () => {}) {
  const streams = new Set(); // open /api/events connections: { token, res }

  // Push every connected employee their current data. Streams whose code was revoked are closed.
  const broadcast = () => {
    for (const s of streams) {
      const emp = db.data.employees.find(e => e.token === s.token);
      if (emp) s.res.write(`data: ${JSON.stringify(snapshot(db, emp))}\n\n`);
      else { s.res.end(); streams.delete(s); }
    }
  };
  const heartbeat = setInterval(() => { for (const s of streams) s.res.write(': ping\n\n'); }, 25000);
  heartbeat.unref();

  const server = https.createServer({ key, cert }, async (req, res) => {
    const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    try {
      const emp = findEmployee(db.data, req.headers.authorization);
      if (!emp) return send(401, { error: 'This connection code is not valid anymore. Ask your employer for a new one.' });
      const { pathname } = new URL(req.url, 'http://localhost');

      if (req.method === 'GET' && pathname === '/api/me') return send(200, snapshot(db, emp));

      if (req.method === 'GET' && pathname === '/api/events') { // first message is the full pull, then pushes
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        const s = { token: emp.token, res };
        streams.add(s);
        res.on('close', () => streams.delete(s));
        return res.write(`data: ${JSON.stringify(snapshot(db, emp))}\n\n`);
      }

      // The employee app sends the state it wants: its lines, and whether the week is submitted.
      // submit:false on a submitted week is a recall. Approved weeks are locked.
      const m = /^\/api\/weeks\/([\d-]+)$/.exec(pathname);
      if (!m || !L.isWeekStart(m[1]) || req.method !== 'PUT') return send(404, { error: 'Not found' });
      const ws = m[1];
      const body = await readBody(req);
      const weeks = (db.data.weeks[emp.id] ??= {});
      const doc = weeks[ws] ?? { status: 'draft', entries: [] };
      if (doc.status === 'approved') return send(409, { error: 'This week was already approved.', week: doc });
      try { doc.entries = L.cleanEntries(ws, body.entries); } catch (e) { return send(400, { error: e.message }); }
      const now = new Date().toISOString();
      doc.updatedAt = now;
      if (body.submit && doc.status !== 'submitted') Object.assign(doc, { status: 'submitted', submittedAt: now, contractMinutes: Math.round(emp.contractHours * 60) });
      if (!body.submit && doc.status === 'submitted') { doc.status = 'draft'; delete doc.submittedAt; delete doc.contractMinutes; }
      weeks[ws] = doc;
      db.save();
      onChange();
      broadcast();
      send(200, doc);
    } catch (e) {
      send(e.status || 500, { error: e.message });
    }
  });
  server.broadcast = broadcast;
  return server;
}

// Employer decision. Approve only a submitted week; return (reject) a submitted or approved one.
function review(db, empId, ws, status, comment = '') {
  const doc = db.data.weeks[empId]?.[ws];
  const allowed = status === 'approved' ? ['submitted'] : status === 'rejected' ? ['submitted', 'approved'] : [];
  if (!doc || !allowed.includes(doc.status)) throw new Error('This week is not waiting for review.');
  Object.assign(doc, { status, comment: String(comment).slice(0, 2000), reviewedAt: new Date().toISOString() });
  db.save();
  return doc;
}

// Network adapters with addresses employees can use (link-local IPv6 needs a zone id, so it is left out).
const adapters = ifaces => Object.entries(ifaces)
  .map(([name, list]) => ({ name, addresses: list.filter(a => !a.internal && !a.address.startsWith('fe80')).map(a => a.address) }))
  .filter(a => a.addresses.length);

// The host part of the connection code. Default: the computer name, which keeps working when the IP changes
// (VPN on or off, other Wi-Fi). Or the current address of a chosen adapter, or a custom address.
function publicAddress({ adapter, host }, ifaces, hostname) {
  const mode = adapter ?? (host ? 'custom' : ''); // settings from 0.0.1 only had "host"
  if (mode === 'custom' && host) return host;
  const ips = adapters(ifaces).find(a => a.name === mode)?.addresses ?? [];
  const ip = ips.find(a => !a.includes(':')) ?? ips[0];
  return !ip ? hostname : ip.includes(':') ? `[${ip}]` : ip;
}

// ---- The employer's certificate ----
// Minimal DER encoding, enough for one self-signed certificate (no dependency needed).
const der = (tag, ...parts) => {
  const body = Buffer.concat(parts), n = body.length;
  return Buffer.concat([Buffer.from([tag, ...(n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255])]), body]);
};
const seq = (...parts) => der(0x30, ...parts);
const ECDSA_SHA256 = seq(der(0x06, Buffer.from('2a8648ce3d040302', 'hex')));
const NAME = seq(der(0x31, seq(der(0x06, Buffer.from('550403', 'hex')), der(0x0c, Buffer.from('Timesheet employer')))));
const utcTime = iso => der(0x17, Buffer.from(`${iso.slice(2).replace(/\D/g, '')}Z`)); // YYMMDDHHMMSSZ

// Self-signed ECDSA P-256 certificate. Trust comes from its fingerprint in the connection code, not from a CA, so it is
// valid over UTCTime's whole range: a wrong clock on either PC never breaks the connection.
function makeCertificate() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([2]))), // X.509 v3
    der(0x02, Buffer.concat([Buffer.from([1]), crypto.randomBytes(15)])), // positive serial number
    ECDSA_SHA256, NAME, seq(utcTime('2000-01-01T00:00:00'), utcTime('2049-12-31T23:59:59')), NAME,
    publicKey.export({ type: 'spki', format: 'der' }));
  const cert = seq(tbs, ECDSA_SHA256, der(0x03, Buffer.from([0]), crypto.sign('sha256', tbs, privateKey)));
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    cert: `-----BEGIN CERTIFICATE-----\n${cert.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`,
  };
}

// SHA-256 of a certificate (DER bytes), as it appears in the connection code after the token.
const fingerprint = raw => crypto.createHash('sha256').update(raw).digest('base64url');
const certFingerprint = pem => fingerprint(new crypto.X509Certificate(pem).raw);

// ---- Employee side ----
// HTTPS request to the employer. The socket is handed to HTTP only after the employer's certificate matched the
// fingerprint from the connection code, so the token and the data never reach another server.
function employerRequest({ url, token, fingerprint: pin }, method, route, { body, signal } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(new URL(route, url), {
      method, signal, // no agent: our createConnection below makes every socket
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      createConnection({ host, port }, done) {
        const socket = tls.connect({ host, port, rejectUnauthorized: false }); // checked by fingerprint just below
        const onError = e => done(e);
        socket.once('error', onError);
        socket.once('secureConnect', () => {
          socket.off('error', onError);
          const raw = socket.getPeerCertificate().raw;
          if (raw && pin && fingerprint(raw) === pin) return done(null, socket);
          socket.destroy();
          done(Object.assign(new Error("The employer's certificate doesn't match the connection code"), { code: 'CERT_MISMATCH' }));
        });
      },
    }, resolve);
    req.on('error', reject); // `on`, not `once`: a late connection error can follow an abort
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

// Why the employer's app can't be reached, in words the employee can act on.
function unreachable(err, url) {
  const host = new URL(url).hostname;
  const codes = [err.code, err.cause?.code, ...(err.errors ?? err.cause?.errors ?? []).map(e => e.code)];
  if (codes.includes('CERT_MISMATCH'))
    return `${host} answered, but it isn't the Timesheet your connection code was made for. If your employer reinstalled Timesheet `
      + 'or changed computer, ask for a new code.';
  if (codes.includes('ENOTFOUND') || codes.includes('EAI_AGAIN'))
    return `No computer called ${host} was found. Check that you're on the same network or VPN as your employer.`;
  if (codes.includes('ECONNREFUSED'))
    return `${host} was found, but Timesheet isn't open there. Ask your employer to open Timesheet.`;
  return `${host} doesn't answer. Check that Timesheet is open on your employer's computer and that its firewall lets Timesheet through `
    + '(reinstalling Timesheet there with the firewall option ticked fixes it).';
}

module.exports = { createServer, review, adapters, publicAddress, makeCertificate, fingerprint, certFingerprint, employerRequest, unreachable };
