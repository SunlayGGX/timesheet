const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer, review, publicAddress, unreachable } = require('../server');

test('pull on connect, push on change, submit/recall/lock, employer review', async t => {
  const db = { data: { employees: [{ id: 'e1', name: 'Ana', contractHours: 40, startWeek: '2026-12-07', token: 'secret-token' }], weeks: {} }, save() {} };
  const server = createServer(db).listen(0);
  t.after(() => { server.close(); server.closeAllConnections(); });
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = (token = 'secret-token') => ({ authorization: `Bearer ${token}` });
  const req = (method, path, body, token) =>
    fetch(base + path, { method, headers: auth(token), body: body && JSON.stringify(body) })
      .then(async r => ({ status: r.status, body: await r.json() }));
  const put = (body, week = '2026-12-07') => req('PUT', `/api/weeks/${week}`, body);
  const entries = [{ id: 'a', date: '2026-12-07', minutes: 480, note: 'Design review' }];

  // live connection: first message is the full pull
  const events = (await fetch(`${base}/api/events`, { headers: auth() })).body.getReader();
  const decoder = new TextDecoder();
  const nextPush = async () => {
    let s = '';
    while (!s.includes('\n\n')) s += decoder.decode((await events.read()).value);
    return JSON.parse(s.slice(s.indexOf('data: ') + 6, s.indexOf('\n\n')));
  };
  assert.equal((await nextPush()).employee.name, 'Ana');

  assert.equal((await req('GET', '/api/me', null, 'wrong')).status, 401);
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
  for (let r; !(r = await events.read()).done;);
  assert.equal((await req('GET', '/api/me')).status, 401);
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
  const fail = url => fetch(url, { signal: AbortSignal.timeout(5000) }).then(() => assert.fail('should not connect'), e => unreachable(e, url));
  const closed = createServer({ data: { employees: [], weeks: {} }, save() {} }).listen(0, '127.0.0.1');
  await new Promise(r => closed.once('listening', r));
  const port = closed.address().port;
  closed.close();
  assert.match(await fail(`http://127.0.0.1:${port}`), /isn't open there/);
  assert.match(await fail('http://no-such-pc.invalid:4780'), /No computer called no-such-pc\.invalid/);
  assert.match(unreachable(new DOMException('timed out', 'TimeoutError'), 'http://OFFICE-PC:4780'), /office-pc doesn't answer/);
});
