const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const crypto = require('node:crypto');
const { createServer, review, publicAddress, makeCertificate, certFingerprint, employerRequest, unreachable } = require('../server');

const cert = makeCertificate();
const pin = certFingerprint(cert.cert);
const listen = async server => {
  server.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return `https://127.0.0.1:${server.address().port}`;
};
const json = async res => {
  res.setEncoding('utf8');
  let s = '';
  for await (const c of res) s += c;
  return { status: res.statusCode, body: JSON.parse(s) };
};

test('pull on connect, push on change, submit/recall/lock, employer review', async t => {
  const db = { data: { employees: [{ id: 'e1', name: 'Ana', contractHours: 40, startWeek: '2026-12-07', token: 'secret-token' }], weeks: {} }, save() {} };
  const server = createServer(db, cert);
  t.after(() => { server.close(); server.closeAllConnections(); });
  const url = await listen(server);
  const creds = (token = 'secret-token') => ({ url, token, fingerprint: pin });
  const req = (method, path, body, token) => employerRequest(creds(token), method, path, { body }).then(json);
  const put = (body, week = '2026-12-07') => req('PUT', `/api/weeks/${week}`, body);
  const entries = [{ id: 'a', date: '2026-12-07', minutes: 480, note: 'Design review' }];

  // live connection: first message is the full pull
  const events = await employerRequest(creds(), 'GET', '/api/events');
  events.setEncoding('utf8');
  const stream = events[Symbol.asyncIterator]();
  let buffer = '';
  const nextPush = async () => {
    while (!buffer.includes('\n\n')) buffer += (await stream.next()).value;
    const message = buffer.slice(0, buffer.indexOf('\n\n'));
    buffer = buffer.slice(buffer.indexOf('\n\n') + 2);
    return JSON.parse(message.slice(message.indexOf('data: ') + 6));
  };
  assert.equal((await nextPush()).employee.name, 'Ana');

  assert.equal((await req('GET', '/api/me', undefined, 'wrong')).status, 401);
  assert.equal((await put({ entries }, '2026-12-08')).status, 404); // not a Monday
  assert.equal((await put({ entries: 'nope' })).status, 400);
  assert.equal((await put({ entries })).body.status, 'draft');
  assert.equal((await nextPush()).weeks['2026-12-07'].entries[0].note, 'Design review'); // pushed after the change

  const sub = await put({ entries, submit: true });
  assert.equal(sub.body.status, 'submitted');
  assert.equal(sub.body.contractMinutes, 2400);
  assert.equal((await put({ entries, submit: false })).body.status, 'draft'); // recall
  assert.throws(() => review(db, 'e1', '2026-12-07', 'approved')); // nothing to approve after recall

  await put({ entries, submit: true });
  assert.equal(review(db, 'e1', '2026-12-07', 'approved').status, 'approved');
  const locked = await put({ entries: [], submit: false });
  assert.equal(locked.status, 409); // approved weeks stay locked; the employer's copy comes back
  assert.equal(locked.body.week.entries.length, 1);

  assert.equal(review(db, 'e1', '2026-12-07', 'rejected', 'Missing Friday').comment, 'Missing Friday');
  assert.equal((await put({ entries })).body.status, 'rejected'); // returned weeks are editable
  assert.equal((await put({ entries, submit: true })).body.status, 'submitted');

  db.data.employees[0].token = 'new-token'; // employer issues a new code: the old stream is closed
  server.broadcast();
  while (!(await stream.next()).done);
  assert.equal((await req('GET', '/api/me')).status, 401);
});

test('certificate pinning: nothing is sent to a server whose certificate is not the one in the code', async t => {
  const x = new crypto.X509Certificate(cert.cert);
  assert.ok(x.verify(x.publicKey)); // well-formed and self-signed
  assert.equal(pin.length, 43);

  let requests = 0;
  const impostor = https.createServer(makeCertificate(), (q, s) => { requests++; s.end('{}'); });
  t.after(() => impostor.close());
  const url = await listen(impostor);
  const err = await employerRequest({ url, token: 'secret-token', fingerprint: pin }, 'GET', '/api/me').then(() => null, e => e);
  assert.equal(err?.code, 'CERT_MISMATCH');
  assert.equal(requests, 0); // the token never left
  assert.match(unreachable(err, url), /isn't the Timesheet your connection code was made for/);
});

test('connection code address: computer name by default, adapter address or custom on request', () => {
  const ifaces = {
    Ethernet: [{ address: 'fe80::1', internal: false }, { address: '192.168.1.20', internal: false }],
    Tailscale: [{ address: 'fd7a:115c::5', internal: false }],
    'Loopback Pseudo-Interface 1': [{ address: '127.0.0.1', internal: true }],
  };
  assert.equal(publicAddress({}, ifaces, 'OFFICE-PC'), 'OFFICE-PC');
  assert.equal(publicAddress({ adapter: '' }, ifaces, 'OFFICE-PC'), 'OFFICE-PC');
  assert.equal(publicAddress({ adapter: 'Ethernet' }, ifaces, 'OFFICE-PC'), '192.168.1.20'); // IPv4 first, never link-local
  assert.equal(publicAddress({ adapter: 'Tailscale' }, ifaces, 'OFFICE-PC'), '[fd7a:115c::5]'); // IPv6 bracketed for the URL
  assert.equal(publicAddress({ adapter: 'Wi-Fi' }, ifaces, 'OFFICE-PC'), 'OFFICE-PC'); // unplugged adapter: fall back
  assert.equal(publicAddress({ adapter: 'custom', host: 'pc.example.com' }, ifaces, 'OFFICE-PC'), 'pc.example.com');
  assert.equal(publicAddress({ host: '10.0.0.5' }, ifaces, 'OFFICE-PC'), '10.0.0.5'); // settings saved before "adapter" existed
});

test('unreachable: says why the employer cannot be reached', async () => {
  const fail = url => employerRequest({ url, token: 't', fingerprint: pin }, 'GET', '/api/me', { signal: AbortSignal.timeout(5000) })
    .then(() => assert.fail('should not connect'), e => unreachable(e, url));
  const closed = createServer({ data: { employees: [], weeks: {} }, save() {} }, cert);
  const url = await listen(closed);
  closed.close();
  assert.match(await fail(url), /isn't open there/);
  assert.match(await fail('https://no-such-pc.invalid:4780'), /No computer called no-such-pc\.invalid/);
  assert.match(unreachable(new DOMException('timed out', 'TimeoutError'), 'https://OFFICE-PC:4780'), /office-pc doesn't answer/);
});
