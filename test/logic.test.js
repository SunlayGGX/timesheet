const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/logic');

test('parseHours reads the usual ways of typing time', () => {
  const ok = [['7.5', 450], ['7,5', 450], ['7:30', 450], ['7h30', 450], ['7h 30m', 450], ['7h', 420], ['45m', 45], ['90 min', 90], ['.25', 15], ['1.5h', 90], ['', 0]];
  for (const [input, min] of ok) assert.equal(L.parseHours(input), min, input);
  for (const bad of ['abc', '7:75', '25', '-1', '1:2:3']) assert.equal(L.parseHours(bad), null, bad);
});

test('weeks run Monday to Sunday with ISO numbering', () => {
  assert.equal(L.mondayOf('2026-12-13'), '2026-12-07');
  assert.equal(L.mondayOf('2026-12-07'), '2026-12-07');
  assert.equal(L.isoWeek('2026-12-07'), '2026-W50');
  assert.equal(L.isoWeek('2026-12-28'), '2026-W53');
  assert.equal(L.isoWeek('2027-01-04'), '2027-W01');
  assert.equal(L.isWeekStart('2026-12-08'), false);
  assert.equal(L.isWeekStart('2026-02-30'), false);
});

test('hours debt counts finished and submitted weeks, colored by size', () => {
  const p = { contractHours: 40, startWeek: '2026-11-23' };
  const line = (date, h) => ({ id: date + h, date, minutes: h * 60, note: '' });
  const weeks = {
    '2026-11-23': { status: 'approved', contractMinutes: 2400, entries: [line('2026-11-23', 38)] }, // 2 h short
    '2026-12-07': { status: 'draft', entries: [line('2026-12-07', 8)] }, // current week: not counted yet
  };
  assert.equal(L.debt(p, weeks, '2026-12-09'), 42 * 60); // week of Nov 30 ended with nothing logged
  weeks['2026-11-30'] = { status: 'submitted', contractMinutes: 2400, entries: [line('2026-11-30', 45)] };
  assert.equal(L.debt(p, weeks, '2026-12-09'), -3 * 60);
  assert.equal(L.debtLevel(-180, p), 'good');
  assert.equal(L.debtLevel(40 * 60, p), 'warn');
  assert.equal(L.debtLevel(40 * 60 + 1, p), 'bad');
});

test('lines from the employee app are validated', () => {
  assert.throws(() => L.cleanEntries('2026-12-07', [{ id: 'a', date: '2026-12-14', minutes: 60, note: '' }]));
  assert.throws(() => L.cleanEntries('2026-12-07', [{ id: 'a', date: '2026-12-07', minutes: 2000, note: '' }]));
  assert.throws(() => L.cleanEntries('2026-12-07', 'nope'));
  const blank = { id: 'a', date: '2026-12-07', minutes: 0, note: ' ' };
  assert.deepEqual(L.cleanEntries('2026-12-07', [blank]), [blank]); // kept so both copies match
  assert.deepEqual(L.exportJSON({ id: 'x', name: 'A', contractHours: 40 }, '2026-12-07', { status: 'approved', entries: [blank] }).entries, []);
});

test('CSV export escapes text and blocks formulas', () => {
  const csv = L.toCSV({ id: 'x', name: 'Zoé', contractHours: 40 }, '2026-12-07',
    { status: 'approved', entries: [{ id: 'a', date: '2026-12-07', minutes: 90, note: '=cmd, "quoted"' }] });
  assert.match(csv, /"'=cmd, ""quoted"""/);
  assert.match(csv, /Zoé,2026-12-07,1\.5,90,/);
});

test('week schedule: contract spread over working days from Monday, counted to the end of today', () => {
  const p = { contractHours: 37.5, workingDays: 5 }, ws = '2026-12-07';
  assert.equal(L.dueSoFar(p, null, ws, '2026-12-06'), 0); // week not started
  assert.equal(L.dueSoFar(p, null, ws, '2026-12-07'), 450); // Monday: 7:30
  assert.equal(L.dueSoFar(p, null, ws, '2026-12-09'), 1350); // Wednesday: 22:30
  assert.equal(L.dueSoFar(p, null, ws, '2026-12-12'), 2250); // Saturday: whole contract
  assert.equal(L.dueSoFar({ contractHours: 32, workingDays: 4 }, null, ws, '2026-12-10'), 1920); // Thursday, 4-day week: all 32 h
  assert.equal(L.dueSoFar({ contractHours: 40 }, { contractMinutes: 2100 }, ws, '2026-12-08'), 840); // default 5 days, submitted contract
});

test('update check compares versions part by part', () => {
  assert.equal(L.isNewer('0.0.2', '0.0.1'), true);
  assert.equal(L.isNewer('0.1.10', '0.1.9'), true);
  assert.equal(L.isNewer('0.0.1', '0.0.1'), false);
  assert.equal(L.isNewer('0.0.1', '0.1.0'), false);
  assert.equal(L.isNewer('1.0', '0.9.9'), true);
});
