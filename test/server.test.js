const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const crypto = require('node:crypto');
const { createServer, review, reviewRequest, publicAddress, makeCertificate, certFingerprint, employerRequest, unreachable } = require('../server');
const L = require('../src/logic');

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

test('pull, push, day-by-day submission, merge rules, employer review', async t => {
  const db = { data: {
    employees: [{ id: 'e1', name: 'Ana', contractHours: 40, startDate: '2026-11-02', illnessHours: 8, vacationHours: 80, token: 'secret-token' }],
    weeks: {}, grants: [], requests: [], settings: { vacationNoticeDays: 10 },
  }, save() {} };
  const hol = { '2026-12-11': { name: 'Test holiday', kind: 'holiday' } };
  const server = createServer(db, cert, { holidays: () => hol });
  t.after(() => { server.close(); server.closeAllConnections(); });
  const url = await listen(server);
  const creds = (token = 'secret-token') => ({ url, token, fingerprint: pin });
  const req = (method, path, body, token) => employerRequest(creds(token), method, path, { body }).then(json);
  const put = (body, week = '2026-12-07') => req('PUT', `/api/weeks/${week}`, body);
  const mon = { id: 'a', date: '2026-12-07', minutes: 480, note: 'Design review' };
  const tue = { id: 'b', date: '2026-12-08', minutes: 450, note: 'Build' };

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
  const first = await nextPush();
  assert.equal(first.employee.startDate, '2026-11-02');
  assert.deepEqual(first.holidays, hol);
  assert.equal(first.company.vacationNoticeDays, 10);

  assert.equal((await req('GET', '/api/me', undefined, 'wrong')).status, 401);
  assert.equal((await put({ entries: [mon] }, '2026-12-08')).status, 404); // not a Monday
  assert.equal((await put({ entries: 'nope' })).status, 400);
  assert.equal((await put({ entries: [mon] })).body.week.status, 'draft');
  assert.equal((await nextPush()).weeks['2026-12-07'].entries[0].note, 'Design review'); // pushed after the change

  // submit Monday and Tuesday, recall, submit again
  const sub = (await put({ entries: [mon, tue], submittedThrough: '2026-12-08' })).body.week;
  assert.equal(sub.status, 'submitted');
  assert.deepEqual(first.employee.contracts.map(c => [c.from, c.hours]), [['2026-11-02', 40]]); // flat 0.1.1 contract read as a list
  assert.equal(first.employee.contractHours, 40); // kept for older employee apps
  assert.equal((await put({ entries: [mon, tue], submittedThrough: null })).body.week.status, 'draft'); // recall
  assert.throws(() => review(db, 'e1', '2026-12-07', 'approved')); // nothing waiting after the recall
  await put({ entries: [mon, tue], submittedThrough: '2026-12-08' });
  assert.equal(review(db, 'e1', '2026-12-07', 'approved').approvedThrough, '2026-12-08');

  // approved days keep the employer's copy; later days stay open and can be submitted next
  const wed = { id: 'c', date: '2026-12-09', minutes: 420, note: 'Tests' };
  const r1 = (await put({ entries: [{ ...mon, minutes: 60 }, tue, wed], submittedThrough: '2026-12-09' })).body;
  assert.equal(r1.ignored, true);
  assert.equal(r1.week.entries.find(e => e.id === 'a').minutes, 480);
  assert.equal(r1.week.status, 'submitted');
  assert.equal((await put({ entries: [mon, tue, wed], submittedThrough: null })).body.week.submittedThrough, '2026-12-08'); // a recall keeps the approved days
  await put({ entries: [mon, tue, wed], submittedThrough: '2026-12-09' });
  const back = review(db, 'e1', '2026-12-07', 'rejected', 'Wednesday is too short');
  assert.deepEqual([back.status, back.submittedThrough, back.approvedThrough], ['rejected', '2026-12-08', '2026-12-08']);

  // 24 h a day, holidays included; leave can't go below zero
  assert.match((await put({ entries: [mon, tue, { ...wed, date: '2026-12-11', minutes: 1000 }] })).body.error, /More than 24 h on 2026-12-11/);
  const sick = { id: 'd', date: '2026-12-10', minutes: 9 * 60, note: '', kind: 'illness' };
  assert.match((await put({ entries: [mon, tue, sick] })).body.error, /Not enough illness leave/);
  assert.equal((await put({ entries: [mon, tue, { ...sick, minutes: 480 }] })).status, 200);
  // leave on a company weekday only; a line stored before the weekdays changed stays
  assert.match((await put({ entries: [mon, tue, { ...sick, minutes: 480 }, { ...sick, id: 'sat', date: '2026-12-12', minutes: 60 }] })).body.error, /Illness leave can only be taken on weekdays/);
  assert.match((await put({ entries: [mon, tue, { ...sick, minutes: 480 }, { ...sick, id: 'sun', date: '2026-12-13', minutes: 60, kind: 'free' }] })).body.error, /Free hours can only be taken on weekdays/);
  db.data.settings.weekDays = [0, 1, 2, 4]; // Thursday no longer a weekday
  assert.equal((await put({ entries: [mon, tue, { ...sick, minutes: 480 }] })).status, 200);
  assert.match((await put({ entries: [mon, tue, { ...sick, minutes: 240 }] })).body.error, /weekdays/);
  delete db.data.settings.weekDays;

  // goals: each side edits its own part, this week or later
  const thisWeek = L.mondayOf(L.today()), pastWeek = L.addDays(thisWeek, -7);
  for (const [w, over] of [[thisWeek, false], [pastWeek, true]]) {
    const thu = L.addDays(w, 3), week = (db.data.weeks.e1[w] ??= { entries: [] });
    week.goals = { week: { employer: 'Ship v2', employee: 'Old' }, days: { [thu]: { employer: 'Demo', employee: '' } } };
    const was = structuredClone(week.goals), goals = { week: { employer: 'hacked', employee: 'Finish tests' }, days: { [thu]: { employer: 'x', employee: 'Rehearse' } } };
    const g = (await put({ entries: [], goals }, w)).body;
    assert.equal(g.goalsIgnored, over);
    assert.deepEqual(g.week.goals, over ? was : { week: { employer: 'Ship v2', employee: 'Finish tests' }, days: { [thu]: { employer: 'Demo', employee: 'Rehearse' } } });
  }
  assert.equal((await put({ entries: [], goals: db.data.weeks.e1[pastWeek].goals }, pastWeek)).body.goalsIgnored, false); // unchanged: nothing to say

  // vacation: notice period, cancel, approval fills working days (not the weekend, not holidays) and the employee can't remove it
  const soon = L.addDays(L.today(), 3), later = L.mondayOf(L.addDays(L.today(), 40));
  assert.match((await req('POST', '/api/requests', { from: soon, to: soon })).body.error, /10 days ahead/);
  assert.match((await req('POST', '/api/requests', { from: L.addDays(later, 5), to: L.addDays(later, 6) })).body.error, /weekdays/); // Sat-Sun
  const cancel = await req('POST', '/api/requests', { from: later, to: later });
  assert.equal(cancel.status, 201);
  assert.equal((await req('DELETE', `/api/requests/${cancel.body.id}`)).status, 200);
  const ask = (await req('POST', '/api/requests', { from: later, to: L.addDays(later, 6), note: 'Trip' })).body;
  hol[L.addDays(later, 2)] = { name: 'Mid-week holiday', kind: 'holiday' };
  const done = reviewRequest(db, ask.id, 'approved', '', hol);
  assert.equal(done.filled, 4 * 480); // Mon, Tue, Thu, Fri
  assert.equal((await req('DELETE', `/api/requests/${ask.id}`)).status, 409); // answered: can't cancel
  const vac = await put({ entries: [] }, later);
  assert.equal(vac.body.week.entries.filter(e => e.kind === 'vacation').length, 4);
  assert.equal(L.balances(db.data.employees[0], db.data.weeks.e1, []).vacation <= 80 * 60, true);

  db.data.employees[0].token = 'new-token'; // employer issues a new code: the old stream is closed
  server.broadcast();
  while (!(await stream.next()).done);
  assert.equal((await req('GET', '/api/me')).status, 401);
});

test('live: who is connected and their timer; asking to submit reaches only apps that understand it', async t => {
  const db = { data: { employees: [{ id: 'e1', name: 'Ana', token: 'token-one', contractHours: 40, startDate: '2026-11-02' }, { id: 'e2', name: 'Bob', token: 'token-two', contractHours: 40, startDate: '2026-11-02' }],
    weeks: {}, grants: [], requests: [], settings: {} }, save() {} };
  let changes = 0;
  const server = createServer(db, cert, { onLive: () => changes++ });
  t.after(() => { server.close(); server.closeAllConnections(); });
  const url = await listen(server);
  const req = (token, method, path, body) => employerRequest({ url, token, fingerprint: pin }, method, path, { body });
  const until = async ok => { for (let i = 0; !ok() && i < 100; i++) await new Promise(r => setTimeout(r, 20)); assert.ok(ok()); };
  assert.deepEqual(server.live(), {});

  const ana = await req('token-one', 'GET', '/api/events?timer=running'), bob = await req('token-two', 'GET', '/api/events'); // Bob: before 0.6.0
  let got = '';
  ana.setEncoding('utf8').on('data', c => { got += c; });
  bob.resume();
  assert.deepEqual(server.live(), { e1: 'running', e2: 'old' });
  assert.equal((await json(await req('token-one', 'PUT', '/api/timer', { timer: 'paused' }))).status, 200);
  assert.equal((await json(await req('token-one', 'PUT', '/api/timer', { timer: '<b>' }))).status, 400);
  assert.deepEqual(server.live(), { e1: 'paused', e2: 'old' });
  server.ask('e1', '2026-12-07');
  await until(() => got.includes('ask: 2026-12-07\n\n'));
  assert.ok(!got.split('\n').some(l => l.startsWith('data: ') && l.includes('ask:'))); // an older app would read data lines as a snapshot

  const before = changes;
  ana.destroy();
  await until(() => !server.live().e1); // closed: not known anymore
  assert.ok(changes > before);
});

test('approved vacation follows the contract in force on each day', () => {
  const later = L.mondayOf(L.addDays(L.today(), 60));
  const emp = { id: 'e1', name: 'Ana', token: 't', contracts: [
    { from: '2026-01-01', hours: 40, workingDays: 5, vacationHours: 200, illnessHours: 0 },
    { from: L.addDays(later, 2), hours: 24, workingDays: 3, vacationHours: 200, illnessHours: 0 }, // from Wednesday: Mon-Wed at 8 h
  ] };
  const db = { data: { employees: [emp], weeks: {}, grants: [], requests: [{ id: 'r1', employeeId: 'e1', from: later, to: L.addDays(later, 6), note: '', status: 'pending' }] }, save() {} };
  db.data.settings = { weekDays: [1, 2, 3, 4, 5] }; // company weekdays Tue-Sat: no vacation on Monday
  const r = reviewRequest(db, 'r1', 'approved', '', {});
  // Mon is not a company weekday; Tue at 8 h (old contract), Wed at 8 h (new contract, its 3rd working day); Thu, Fri are off under the new one
  assert.deepEqual(db.data.weeks.e1[later].entries.map(e => [e.date, e.minutes]), [[L.addDays(later, 1), 480], [L.addDays(later, 2), 480]]);
  assert.equal(r.filled, 2 * 480);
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
