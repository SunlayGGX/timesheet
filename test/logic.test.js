const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../src/logic');

const line = (date, h, kind) => ({ id: `${date}-${h}-${kind ?? ''}`, date, minutes: Math.round(h * 60), note: '', ...(kind && { kind }) });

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

test('hours debt: past weeks, the submitted days of this week, nothing before the contract start', () => {
  const p = { contractHours: 40, startDate: '2026-11-25' }; // a Wednesday: that week owes 3 days = 24 h
  const weeks = {
    '2026-11-23': { entries: [line('2026-11-23', 8), line('2026-11-25', 8), line('2026-11-26', 8), line('2026-11-27', 6)] }, // Monday is before the start
    '2026-12-07': { entries: [line('2026-12-07', 8), line('2026-12-08', 9)] }, // current week, nothing submitted
  };
  assert.equal(L.debt(p, weeks, {}, '2026-12-09'), 2 * 60 + 40 * 60); // start week 2 h short + empty week of Nov 30
  weeks['2026-12-07'].submittedThrough = '2026-12-08';
  assert.equal(L.debt(p, weeks, {}, '2026-12-09'), 42 * 60 - 1 * 60); // Mon+Tue submitted: 17 h for 16 due
  assert.equal(L.debt(p, weeks, { '2026-12-01': { name: 'X', kind: 'holiday' } }, '2026-12-09'), 41 * 60 - 8 * 60); // holiday fills a day
  assert.equal(L.debtLevel(-180, p), 'good');
  assert.equal(L.debtLevel(40 * 60, p), 'warn');
  assert.equal(L.debtLevel(40 * 60 + 1, p), 'bad');
  const company = { debtSoft: 10, debtHard: 20 };
  assert.equal(L.limitLevel(9 * 60, p, company), null);
  assert.equal(L.limitLevel(10 * 60, p, company), 'soft');
  assert.equal(L.limitLevel(25 * 60, p, company), 'hard');
  assert.equal(L.limitLevel(25 * 60, { ...p, debtLimits: false }, company), null);
  assert.equal(L.limitLevel(25 * 60, p, { debtSoft: null, debtHard: null }), null);
});

test('holidays fill working days with the daily share; weekends and days before the start are skipped', () => {
  const p = { contractHours: 37.5, workingDays: 5, startDate: '2026-12-01' };
  const hol = { '2026-12-25': { name: 'Christmas Day', kind: 'holiday' }, '2026-12-26': { name: 'Boxing Day', kind: 'holiday' }, '2026-12-24': { name: 'Eve', kind: 'given' } };
  const auto = L.holidayLines(p, '2026-12-21', null, hol);
  assert.deepEqual(auto.map(l => [l.date, l.minutes, l.kind]), [['2026-12-24', 450, 'given'], ['2026-12-25', 450, 'holiday']]);
  assert.match(auto[0].note, /^Given day — Eve/);
  assert.deepEqual(L.holidayLines({ ...p, startDate: '2027-01-01' }, '2026-12-21', null, hol), []);
});

test('partial submission: through the last filled day, today at the latest, the whole week once over', () => {
  const p = { contractHours: 40 }, ws = '2026-12-07';
  const doc = { entries: [line('2026-12-07', 8), line('2026-12-08', 8), line('2026-12-11', 8)] };
  assert.equal(L.submitThrough(p, ws, doc, {}, '2026-12-09'), '2026-12-08'); // Friday is in the future
  assert.equal(L.submitThrough(p, ws, { ...doc, submittedThrough: '2026-12-08' }, {}, '2026-12-09'), null);
  assert.equal(L.submitThrough(p, ws, { entries: [] }, {}, '2026-12-09'), null);
  assert.equal(L.submitThrough(p, ws, { entries: [] }, {}, '2026-12-14'), '2026-12-13');
  const old = L.normalizeWeek({ status: 'approved', entries: [] }, ws); // 0.0.x week approved as a whole
  assert.equal(old.approvedThrough, '2026-12-13');
  const pending = L.normalizeWeek({ entries: [], approvedThrough: '2026-12-08', submittedThrough: '2026-12-10' }, ws);
  assert.equal(pending.status, 'submitted');
  assert.equal(L.dayLocked(pending, '2026-12-10'), true);
  assert.equal(L.dayLocked(pending, '2026-12-11'), false);
  assert.equal(L.dayApproved(pending, '2026-12-09'), false);
});

test('weeks not submitted: past weeks with hours due or logged on their open days', () => {
  const p = { contractHours: 40, startDate: '2026-11-25' }, now = '2026-12-23'; // current week: Dec 21
  const weeks = {
    '2026-11-30': { submittedThrough: '2026-12-04', entries: [line('2026-12-01', 8)] }, // through Friday, empty weekend: done
    '2026-12-07': { submittedThrough: '2026-12-09', entries: [line('2026-12-07', 8), line('2026-12-10', 7)] }, // partly
    '2026-12-21': { entries: [line('2026-12-21', 8)] },
  };
  const late = () => L.unsubmitted(p, weeks, {}, now).map(u => [u.ws, u.minutes, u.due]);
  assert.deepEqual(late(), [['2026-11-23', 0, 24 * 60], ['2026-12-07', 15 * 60, 40 * 60], ['2026-12-14', 0, 40 * 60]]);
  weeks['2026-11-30'].entries.push(line('2026-12-05', 2)); // worked on Saturday, not sent
  assert.equal(late()[1][0], '2026-11-30');
  assert.deepEqual(L.unsubmitted({ contractHours: 40, startDate: '2026-12-19' }, {}, {}, now), []); // started on a Saturday: nothing due yet
  assert.equal(L.isPastWeek('2026-12-14', '2026-12-20'), false); // Sunday still belongs to its week
  assert.equal(L.isPastWeek('2026-12-14', '2026-12-21'), true);
});

test('goalItems: one goal per line, bullets typed by hand dropped', () => {
  assert.deepEqual(L.goalItems('• Ship v2\n\t- Write docs\n\n•Call Bob\r\n-5% costs\n2 demos'), ['Ship v2', 'Write docs', 'Call Bob', '-5% costs', '2 demos']);
  assert.deepEqual(L.goalItems(undefined), []);
});

test('day closure rounds the day to 15 minutes on its last work line', () => {
  const e = [line('2026-12-07', 2), { id: 'b', date: '2026-12-07', minutes: 127, note: '' }, line('2026-12-07', 1, 'illness')];
  assert.equal(L.roundDay(e, '2026-12-07'), true);
  assert.equal(L.dayTotal(e, '2026-12-07'), 120 + 120 + 60); // 5:07 -> 5:00, taken off the work line
  assert.equal(e[1].minutes, 120);
  const up = [{ id: 'a', date: '2026-12-07', minutes: 68, note: '' }];
  L.roundDay(up, '2026-12-07');
  assert.equal(up[0].minutes, 75);
  assert.equal(L.roundDay([line('2026-12-07', 8)], '2026-12-07'), false); // already round
});

test('leave balances: yearly contract hours reset at the anniversary, grants until they expire', () => {
  const p = { contractHours: 40, startDate: '2026-03-15', vacationHours: 80, illnessHours: 16 };
  const weeks = {
    a: { entries: [line('2026-06-01', 8, 'vacation'), line('2026-06-02', 8, 'vacation'), line('2026-07-01', 4, 'illness')] },
    b: { entries: [line('2027-04-01', 8, 'vacation'), line('2026-11-02', 3, 'free')] },
  };
  const grants = [{ bucket: 'free', minutes: 600, expires: '2026-12-31' }, { bucket: 'vacation', minutes: 480, expires: null }];
  const now = L.balances(p, weeks, grants, '2026-12-09');
  assert.equal(now.resetOn, '2027-03-15');
  assert.equal(now.vacation, (80 - 16) * 60 + 480); // granted hours wait: contract hours expire first
  assert.equal(now.illness, 12 * 60);
  assert.equal(now.free, 7 * 60);
  const next = L.balances(p, weeks, grants, '2027-04-02');
  assert.equal(next.vacation, (80 - 8) * 60 + 480); // new contract year
  assert.equal(next.free, 0); // grant expired
  assert.deepEqual(L.contractYear(p, '2027-03-14'), { from: '2026-03-15', to: '2027-03-14' });
  // remind early enough to give 14 days' notice and take the 64 h left (8 working days ~ 12 calendar days)
  assert.equal(L.vacationReminderFrom(p, 64 * 60, '2027-03-15', 14), '2027-02-17');
  assert.equal(L.vacationReminderFrom(p, 0, '2027-03-15', 14), null);
});

test('lines from the employee app are validated', () => {
  assert.throws(() => L.cleanEntries('2026-12-07', [{ id: 'a', date: '2026-12-14', minutes: 60, note: '' }]));
  assert.throws(() => L.cleanEntries('2026-12-07', [{ id: 'a', date: '2026-12-07', minutes: 2000, note: '' }]));
  assert.throws(() => L.cleanEntries('2026-12-07', 'nope'));
  assert.throws(() => L.cleanEntries('2026-12-07', [line('2026-12-07', 20), line('2026-12-07', 5, 'illness')]), /More than 24 h/);
  assert.throws(() => L.cleanEntries('2026-12-07', [line('2026-12-07', 2, 'holiday')])); // holidays come from the calendar
  const blank = { id: 'a', date: '2026-12-07', minutes: 0, note: ' ' };
  assert.deepEqual(L.cleanEntries('2026-12-07', [blank]), [blank]); // kept so both copies match
  assert.deepEqual(L.exportJSON({ id: 'x', name: 'A', contractHours: 40 }, '2026-12-07', { status: 'approved', entries: [blank] }).entries, []);
});

test('export: approved days only, holidays and leave typed', () => {
  const emp = { id: 'x', name: 'Zoé', contractHours: 40 };
  const doc = { status: 'approved', approvedThrough: '2026-12-08', entries: [{ id: 'a', date: '2026-12-07', minutes: 90, note: '=cmd, "quoted"' }, line('2026-12-08', 8, 'illness'), line('2026-12-09', 8)] };
  const j = L.exportJSON(emp, '2026-12-07', doc, { '2026-12-07': { name: 'Day', kind: 'given' } });
  assert.deepEqual(j.entries.map(e => e.type), ['work', 'given', 'illness']);
  assert.equal(j.contractHours, 16);
  const csv = L.toCSV(emp, '2026-12-07', doc, {});
  assert.match(csv, /"'=cmd, ""quoted"""/);
  assert.match(csv, /Zoé,2026-12-07,1\.5,90,/);
  assert.doesNotMatch(csv, /2026-12-09/);
});

test('week schedule: contract spread over working days from Monday, counted to the end of today', () => {
  const p = { contractHours: 37.5, workingDays: 5 }, ws = '2026-12-07';
  const p0 = { ...p, startDate: '2026-01-01' };
  assert.equal(L.dueSoFar(p0, ws, '2026-12-06'), 0); // week not started
  assert.equal(L.dueSoFar(p0, ws, '2026-12-07'), 450); // Monday: 7:30
  assert.equal(L.dueSoFar(p0, ws, '2026-12-09'), 1350); // Wednesday: 22:30
  assert.equal(L.dueSoFar(p0, ws, '2026-12-12'), 2250); // Saturday: whole contract
  assert.equal(L.dueSoFar({ contractHours: 32, workingDays: 4, startDate: '2026-01-01' }, ws, '2026-12-10'), 1920); // Thursday, 4-day week: all 32 h
  assert.equal(L.weekDue({ ...p, startDate: '2026-12-10' }, ws), 900); // contract starts Thursday: 2 days
});

test('update check compares versions part by part', () => {
  assert.equal(L.isNewer('0.0.2', '0.0.1'), true);
  assert.equal(L.isNewer('0.1.10', '0.1.9'), true);
  assert.equal(L.isNewer('0.0.1', '0.0.1'), false);
  assert.equal(L.isNewer('0.0.1', '0.1.0'), false);
  assert.equal(L.isNewer('1.0', '0.9.9'), true);
});

test('contract changes: each day owes the contract in force, leave is prorated over the contract year', () => {
  const emp = { contracts: [
    { from: '2026-01-01', hours: 40, workingDays: 5, vacationHours: 80, illnessHours: 16 },
    { from: '2026-12-10', hours: 32, workingDays: 4, vacationHours: 160, illnessHours: 0 }, // from Thursday
  ] };
  assert.equal(L.startOf(emp), '2026-01-01');
  assert.equal(L.contractAt(emp, '2026-12-09').hours, 40);
  assert.equal(L.contractAt(emp, '2026-12-10').hours, 32);
  assert.equal(L.contractAt(emp, '2025-12-31'), null);
  assert.equal(L.currentContract(emp, '2026-06-01').hours, 40);
  // Mon-Wed at 8 h, then Thursday at 32/4 = 8 h; Friday is no longer a working day
  assert.equal(L.weekDue(emp, '2026-12-07'), 4 * 480);
  assert.equal(L.isWorkingDay(emp, '2026-12-11'), false);
  assert.equal(L.weekDue(emp, '2026-12-14'), 1920);
  const hol = { '2026-12-09': { name: 'A', kind: 'holiday' }, '2026-12-11': { name: 'B', kind: 'holiday' } };
  assert.deepEqual(L.holidayLines(emp, '2026-12-07', null, hol).map(l => [l.date, l.minutes]), [['2026-12-09', 480]]);
  // debt: week of Dec 7 fully worked under both contracts
  const weeks = {};
  for (let w = '2025-12-29'; w <= '2026-12-07'; w = L.addDays(w, 7)) {
    weeks[w] = { entries: L.weekDays(w).filter(d => L.isWorkingDay(emp, d)).map(d => ({ id: d, date: d, minutes: L.dailyShare(emp, d), note: '' })) };
  }
  assert.equal(L.debt(emp, weeks, {}, '2026-12-14'), 0);
  // contract year Jan 1 to Dec 31, 2026: 343 days at 80 h and 22 days at 160 h of vacation
  assert.equal(L.balances(emp, {}, [], '2026-12-15').vacation, Math.round((80 * 343 + 160 * 22) * 60 / 365));
  assert.equal(L.balances(emp, {}, [], '2027-03-01').vacation, 160 * 60); // next contract year: the new contract only
  assert.equal(L.balances(emp, {}, [], '2026-12-15').illness, Math.round(16 * 60 * 343 / 365));
  assert.equal(L.debtLevel(33 * 60, emp), 'bad'); // more than one week of the current 32 h contract
});

test('timerMs freezes while paused and resumes where it stopped', () => {
  const t = { start: 1000 };
  assert.equal(L.timerMs(t, 61000), 60000);
  t.pausedAt = 61000;
  assert.equal(L.timerMs(t, 999000), 60000);
  t.start += 121000 - t.pausedAt; delete t.pausedAt; // resume 1 min later
  assert.equal(L.timerMs(t, 181000), 120000);
});

test('comboOf names a key press the same way whatever the layout', () => {
  const k = (key, code, mods = {}) => L.comboOf({ key, code, ...mods });
  assert.equal(k(' ', 'Space'), 'Space');
  assert.equal(k('z', 'KeyZ', { ctrlKey: true }), 'Ctrl+Z');
  assert.equal(k('z', 'KeyW', { ctrlKey: true }), 'Ctrl+Z'); // AZERTY: the key printed Z sits where QWERTY has W
  assert.equal(k('Z', 'KeyZ', { ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+Z');
  assert.equal(k('!', 'Digit1', { shiftKey: true }), 'Shift+1');
  assert.equal(k('ArrowLeft', 'ArrowLeft', { altKey: true }), 'Alt+Left');
  assert.equal(k('€', 'KeyE', { ctrlKey: true, altKey: true }), 'Ctrl+Alt+E'); // AltGr
  assert.equal(k('F8', 'F8'), 'F8');
});

test('isWeekDay follows the company weekdays, Monday to Friday by default', () => {
  assert.equal(L.isWeekDay({}, '2026-12-11'), true); // Friday
  assert.equal(L.isWeekDay(undefined, '2026-12-12'), false); // Saturday
  assert.equal(L.isWeekDay({ weekDays: [5, 6] }, '2026-12-13'), true); // Sunday
  assert.equal(L.isWeekDay({ weekDays: [5, 6] }, '2026-12-07'), false); // Monday
});
