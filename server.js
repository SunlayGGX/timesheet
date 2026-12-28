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

const grantsOf = (db, empId) => (db.data.grants ?? []).filter(g => g.employeeId === empId);

// Everything an employee app needs: contract, weeks, the company calendar, leave grants and requests, limits.
const snapshot = (db, emp, holidays = {}) => {
  const { id, name, debtLimits = true } = emp, c = L.currentContract(emp);
  const s = db.data.settings ?? {};
  return {
    // contractHours...illnessHours: the current contract, for employee apps older than 0.2.0
    employee: { id, name, startDate: L.startOf(emp), contracts: L.contracts(emp), debtLimits,
      contractHours: c.hours, workingDays: c.workingDays, vacationHours: c.vacationHours, illnessHours: c.illnessHours },
    weeks: db.data.weeks[emp.id] ?? {},
    holidays,
    grants: grantsOf(db, emp.id),
    requests: (db.data.requests ?? []).filter(r => r.employeeId === emp.id),
    company: { vacationNoticeDays: s.vacationNoticeDays ?? 14, debtSoft: s.debtSoft ?? null, debtHard: s.debtHard ?? null, weekDays: s.weekDays },
  };
};

const TIMER = ['off', 'running', 'paused'];

// hooks.onChange: the database changed. hooks.onLive: who is connected, or a timer, changed.
// hooks.holidays(): the company calendar, date -> { name, kind }.
function createServer(db, { key, cert }, { onChange = () => {}, onLive = () => {}, holidays = () => ({}) } = {}) {
  // Open /api/events connections: { token, res, timer }. timer: one of TIMER, or 'old' (app before 0.6.0: can't tell its
  // timer nor be asked to submit). Never stored.
  const streams = new Set();

  // Push every connected employee their current data. Streams whose code was revoked are closed.
  const broadcast = () => {
    for (const s of streams) {
      const emp = db.data.employees.find(e => e.token === s.token);
      if (emp) s.res.write(`data: ${JSON.stringify(snapshot(db, emp, holidays()))}\n\n`);
      else { s.res.end(); streams.delete(s); }
    }
  };
  // Connected employees: id -> their timer.
  const live = () => {
    const out = {};
    for (const s of streams) {
      const emp = db.data.employees.find(e => e.token === s.token);
      if (emp) out[emp.id] = s.timer;
    }
    return out;
  };
  // Asks a connected employee to submit a week. An "ask:" line and not "data:", which older apps read as a snapshot.
  const ask = (empId, ws) => {
    const token = db.data.employees.find(e => e.id === empId)?.token;
    for (const s of streams) if (s.token === token) s.res.write(`ask: ${ws}\n\n`);
  };
  const heartbeat = setInterval(() => { for (const s of streams) s.res.write(': ping\n\n'); }, 25000);
  heartbeat.unref();

  const server = https.createServer({ key, cert }, async (req, res) => {
    const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    try {
      const emp = findEmployee(db.data, req.headers.authorization);
      if (!emp) return send(401, { error: 'This connection code is not valid anymore. Ask your employer for a new one.' });
      const { pathname, searchParams } = new URL(req.url, 'http://localhost');

      if (req.method === 'GET' && pathname === '/api/me') return send(200, snapshot(db, emp, holidays()));

      if (req.method === 'GET' && pathname === '/api/events') { // first message is the full pull, then pushes
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        const timer = searchParams.get('timer'), s = { token: emp.token, res, timer: timer === null ? 'old' : TIMER.includes(timer) ? timer : 'off' };
        streams.add(s);
        res.on('close', () => { streams.delete(s); onLive(); });
        res.write(`data: ${JSON.stringify(snapshot(db, emp, holidays()))}\n\n`);
        return onLive();
      }

      if (req.method === 'PUT' && pathname === '/api/timer') {
        const { timer } = await readBody(req);
        if (!TIMER.includes(timer)) return send(400, { error: 'Unknown timer state' });
        for (const s of streams) if (s.token === emp.token) s.timer = timer;
        onLive();
        return send(200, {});
      }

      const changed = () => { db.save(); onChange(); broadcast(); };

      // Vacation requests: the employer approves or refuses them in the app.
      if (req.method === 'POST' && pathname === '/api/requests') {
        const b = await readBody(req);
        const notice = db.data.settings?.vacationNoticeDays ?? 14, earliest = L.addDays(L.today(), notice);
        if (!L.isDate(b.from) || !L.isDate(b.to) || b.from > b.to) return send(400, { error: 'Pick the first and the last day of the vacation.' });
        if (b.from < earliest) return send(400, { error: `Vacation must be requested ${notice} days ahead: the first day can be ${earliest} at the earliest.` });
        if (b.to > L.addDays(b.from, 365)) return send(400, { error: 'One request can cover a year at most.' });
        let weekDay = false;
        for (let d = b.from; !weekDay && d <= b.to; d = L.addDays(d, 1)) weekDay = L.isWeekDay(db.data.settings, d);
        if (!weekDay) return send(400, { error: 'Vacation is taken on weekdays: the range has none.' });
        const r = { id: crypto.randomUUID(), employeeId: emp.id, from: b.from, to: b.to, note: String(b.note ?? '').slice(0, 500), status: 'pending', createdAt: new Date().toISOString() };
        (db.data.requests ??= []).push(r);
        changed();
        return send(201, r);
      }
      const rq = /^\/api\/requests\/([\w-]+)$/.exec(pathname);
      if (req.method === 'DELETE' && rq) { // cancel a request the employer hasn't answered yet
        const r = db.data.requests?.find(x => x.id === rq[1] && x.employeeId === emp.id);
        if (!r || r.status !== 'pending') return send(409, { error: 'Your employer already answered this request.' });
        db.data.requests = db.data.requests.filter(x => x !== r);
        changed();
        return send(200, {});
      }

      // The employee app sends the week as it wants it: its lines, its goals, and how far it is submitted
      // (submittedThrough lower than before = recall). Approved days, vacation lines and the employer's goals are kept,
      // and so are all the goals of a past week.
      const m = /^\/api\/weeks\/([\d-]+)$/.exec(pathname);
      if (!m || !L.isWeekStart(m[1]) || req.method !== 'PUT') return send(404, { error: 'Not found' });
      const ws = m[1], end = L.addDays(ws, 6);
      const body = await readBody(req);
      const weeks = (db.data.weeks[emp.id] ??= {});
      const old = L.normalizeWeek(weeks[ws] ?? { entries: [] }, ws);
      let sent;
      try { sent = L.cleanEntries(ws, body.entries); } catch (e) { return send(400, { error: e.message }); }
      // Illness leave and free hours: company weekdays only. Lines already stored stay (the weekdays may have changed since).
      const sig = e => `${e.id}|${e.date}|${e.minutes}|${e.kind}`, stored = new Set(old.entries.map(sig));
      const offDay = sent.find(e => (e.kind === 'illness' || e.kind === 'free') && !L.isWeekDay(db.data.settings, e.date) && !stored.has(sig(e)));
      if (offDay) return send(400, { error: `${L.KIND_LABEL[offDay.kind]} can only be taken on weekdays (${offDay.date}).` });
      const employers = e => L.dayApproved(old, e.date) || e.kind === 'vacation';
      const entries = [...old.entries.filter(employers), ...sent.filter(e => !employers(e))];
      const approvedSig = list => JSON.stringify(list.filter(e => L.dayApproved(old, e.date) && e.kind !== 'vacation').sort((a, b) => a.id.localeCompare(b.id)));
      const ignored = approvedSig(sent) !== approvedSig(old.entries);

      const all = L.lines(emp, ws, { ...old, entries }, holidays());
      const over = L.weekDays(ws).find(d => L.dayTotal(all, d) > L.DAY_MAX);
      if (over) return send(400, { error: `More than 24 h on ${over} (holidays included).` });
      const before = L.balances(emp, weeks, grantsOf(db, emp.id)), after = L.balances(emp, { ...weeks, [ws]: { ...old, entries } }, grantsOf(db, emp.id));
      for (const b of ['illness', 'free']) {
        if (after[b] < 0 && after[b] < before[b]) return send(400, { error: `Not enough ${L.KIND_LABEL[b].toLowerCase()} left for these lines.` });
      }

      let through = body.submittedThrough ?? null;
      if (through !== null && (!L.isDate(through) || through < ws || through > end)) return send(400, { error: 'Invalid submission date' });
      if (!through || (old.approvedThrough && through < old.approvedThrough)) through = old.approvedThrough || null;
      const doc = { ...old, entries, updatedAt: new Date().toISOString() };
      if ((through || '') > (old.submittedThrough || '')) {
        Object.assign(doc, { submittedAt: doc.updatedAt, rejected: false });
      }
      if (through) doc.submittedThrough = through;
      else { delete doc.submittedThrough; delete doc.submittedAt; }

      const text = v => (typeof v === 'string' ? v.slice(0, L.GOAL_MAX) : '');
      const og = old.goals ?? {}, past = L.isPastWeek(ws);
      let goalsIgnored = false;
      const merge = (was, now) => { // the employer's part as stored, the employee's as sent
        const kept = was?.employee ?? '', mine = text(now?.employee);
        if (past && body.goals && mine !== kept) goalsIgnored = true;
        return { employer: was?.employer ?? '', employee: past ? kept : mine };
      };
      doc.goals = { week: merge(og.week, body.goals?.week), days: {} };
      for (const d of L.weekDays(ws)) {
        const slot = merge(og.days?.[d], body.goals?.days?.[d]);
        if (slot.employer || slot.employee) doc.goals.days[d] = slot;
      }
      doc.status = L.weekStatus(doc);
      weeks[ws] = doc;
      changed();
      send(200, { week: doc, ignored, goalsIgnored });
    } catch (e) {
      send(e.status || 500, { error: e.message });
    }
  });
  Object.assign(server, { broadcast, live, ask });
  return server;
}

// Employer decision on the days waiting in a week. Approve: they are locked for good. Return: they go back to the
// employee with a comment; with nothing waiting, a return reopens the approved days.
function review(db, empId, ws, status, comment = '') {
  const doc = L.normalizeWeek(db.data.weeks[empId]?.[ws], ws);
  const pending = doc?.status === 'submitted';
  if (status === 'approved' && pending) Object.assign(doc, { approvedThrough: doc.submittedThrough, rejected: false });
  else if (status === 'rejected' && (pending || doc?.approvedThrough)) {
    if (pending && doc.approvedThrough) doc.submittedThrough = doc.approvedThrough;
    else { delete doc.submittedThrough; delete doc.approvedThrough; }
    doc.rejected = true;
  } else throw new Error('This week is not waiting for review.');
  Object.assign(doc, { comment: String(comment).slice(0, 2000), reviewedAt: new Date().toISOString() });
  doc.status = L.weekStatus(doc);
  db.save();
  return doc;
}

// Employer decision on a vacation request. Approved: each working day of the range (not a holiday, not already
// approved) gets a vacation line of the day's contract share, while vacation hours are left on that day.
function reviewRequest(db, id, status, comment = '', holidays = {}) {
  const r = db.data.requests?.find(x => x.id === id);
  if (!r || r.status !== 'pending') throw new Error('This request was already answered or cancelled.');
  if (!['approved', 'refused'].includes(status)) throw new Error('Unknown decision');
  const emp = db.data.employees.find(e => e.id === r.employeeId);
  Object.assign(r, { status, comment: String(comment).slice(0, 2000), reviewedAt: new Date().toISOString(), filled: 0 });
  const weeks = (db.data.weeks[emp.id] ??= {});
  for (let d = r.from; status === 'approved' && d <= r.to; d = L.addDays(d, 1)) {
    if (!L.isWorkingDay(emp, d) || !L.isWeekDay(db.data.settings, d) || holidays[d]) continue;
    const ws = L.mondayOf(d), doc = L.normalizeWeek((weeks[ws] ??= { entries: [] }), ws);
    if (L.dayApproved(doc, d)) continue;
    const minutes = Math.min(L.dailyShare(emp, d), L.balances(emp, weeks, grantsOf(db, emp.id), d).vacation, L.DAY_MAX - L.dayTotal(doc.entries, d));
    if (minutes <= 0) continue;
    doc.entries.push({ id: crypto.randomUUID(), date: d, minutes, note: r.note ? `Vacation — ${r.note}` : 'Vacation', kind: 'vacation' });
    r.filled += minutes;
  }
  db.save();
  return r;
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

module.exports = { createServer, review, reviewRequest, snapshot, adapters, publicAddress, makeCertificate, fingerprint, certFingerprint, employerRequest, unreachable };
