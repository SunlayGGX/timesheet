// Pure helpers shared by the renderer, the main process and the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Logic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const pad = n => String(n).padStart(2, '0');
  const toISO = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fromISO = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (s, n) => { const d = fromISO(s); d.setDate(d.getDate() + n); return toISO(d); };
  const today = () => toISO(new Date());
  const mondayOf = s => addDays(s, -((fromISO(s).getDay() + 6) % 7));
  const weekDays = ws => Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && toISO(fromISO(s)) === s;
  const isWeekStart = s => isDate(s) && mondayOf(s) === s;

  // ISO 8601 week of the week starting on Monday `ws` (the week belongs to the year of its Thursday).
  function isoWeek(ws) {
    const thu = fromISO(addDays(ws, 3));
    const dayOfYear = Math.round((thu - new Date(thu.getFullYear(), 0, 1)) / 864e5);
    return `${thu.getFullYear()}-W${pad(1 + Math.floor(dayOfYear / 7))}`;
  }
  const weekNumber = ws => Number(isoWeek(ws).slice(-2));
  const rangeFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' });
  const weekLabel = ws => rangeFmt.formatRange(fromISO(ws), fromISO(addDays(ws, 6)));

  const fmt = min => `${min < 0 ? '−' : ''}${Math.floor(Math.abs(min) / 60)}:${pad(Math.abs(min) % 60)}`;
  const toHours = min => Math.round((min / 60) * 100) / 100;
  const DAY_MAX = 1440;

  // "7.5", "7,5", "7:30", "7h30", "7h", "45m", "90 min" -> minutes. null when unreadable or over 24 h.
  function parseHours(input) {
    const s = String(input).trim().toLowerCase().replace(',', '.');
    if (!s) return 0;
    let m, min = null;
    if ((m = s.match(/^(\d+(?:\.\d+)?|\.\d+)\s*h?$/))) min = Math.round(parseFloat(m[1]) * 60);
    else if ((m = s.match(/^(\d+)\s*[:h]\s*(\d{1,2})\s*m?$/)) && Number(m[2]) < 60) min = Number(m[1]) * 60 + Number(m[2]);
    else if ((m = s.match(/^(\d+)\s*m(?:in)?$/))) min = Number(m[1]);
    return min !== null && min <= DAY_MAX ? min : null;
  }

  const worked = entries => entries.reduce((sum, e) => sum + e.minutes, 0);
  const dayTotal = (entries, d) => worked(entries.filter(e => e.date === d));

  /* ---------- contract ---------- */

  const startOf = emp => emp.startDate || emp.startWeek; // startWeek: employees saved by 0.0.x
  const workDays = emp => emp.workingDays || 5;
  // The weekly contract is spread over the first `workingDays` days of the week, from Monday.
  const isWorkingDay = (emp, d) => (fromISO(d).getDay() + 6) % 7 < workDays(emp);
  // Submitted weeks keep the contract they were submitted under.
  const contractMinutes = (emp, doc) => doc?.contractMinutes ?? Math.round(emp.contractHours * 60);
  const dailyShare = (emp, doc) => Math.round(contractMinutes(emp, doc) / workDays(emp));

  // Minutes due in week `ws` up to `through` (included): its working days on or after the contract start.
  function dueThrough(emp, doc, ws, through) {
    const start = startOf(emp) || '0000-01-01';
    const n = weekDays(ws).slice(0, workDays(emp)).filter(d => d >= start && d <= through).length;
    return Math.round((contractMinutes(emp, doc) * n) / workDays(emp));
  }
  const weekDue = (emp, doc, ws) => dueThrough(emp, doc, ws, addDays(ws, 6));
  // Target by the end of `now` in week `ws`. Past weeks: the whole week. Future weeks: nothing.
  const dueSoFar = (emp, doc, ws, now = today()) => dueThrough(emp, doc, ws, now);

  // Holidays and given days on working days are filled with the day's share of the contract. Never stored: computed
  // from the employer's calendar (date -> { name, kind }), so changing the calendar updates every week.
  function holidayLines(emp, ws, doc, holidays = {}) {
    const start = startOf(emp) || '0000-01-01';
    return weekDays(ws).filter(d => holidays[d] && isWorkingDay(emp, d) && d >= start).map(d => ({
      id: `${holidays[d].kind}-${d}`, date: d, minutes: dailyShare(emp, doc), kind: holidays[d].kind, auto: true,
      note: `${holidays[d].kind === 'given' ? 'Given day' : 'Holiday'} — ${holidays[d].name}`,
    }));
  }
  const lines = (emp, ws, doc, holidays) => [...(doc?.entries ?? []), ...holidayLines(emp, ws, doc, holidays)];

  /* ---------- week status: submitted and approved day by day ---------- */

  // Days up to submittedThrough are locked for the employee; up to approvedThrough they are approved.
  // A return (rejected) shows until the next submission, even on a partly approved week.
  const weekStatus = d => (d.submittedThrough && d.submittedThrough > (d.approvedThrough || '') ? 'submitted'
    : d.rejected ? 'rejected' : d.approvedThrough ? 'approved' : 'draft');
  // Weeks from 0.0.x were submitted and approved as a whole.
  function normalizeWeek(doc, ws) {
    if (!doc) return doc;
    const end = addDays(ws, 6);
    if (doc.status === 'submitted' && !doc.submittedThrough) doc.submittedThrough = end;
    if (doc.status === 'approved' && !doc.approvedThrough) doc.approvedThrough = doc.submittedThrough = end;
    if (doc.status === 'rejected' && doc.rejected === undefined) doc.rejected = true;
    doc.entries ??= [];
    doc.status = weekStatus(doc);
    return doc;
  }
  const dayLocked = (doc, d) => !!doc?.submittedThrough && d <= doc.submittedThrough;
  const dayApproved = (doc, d) => !!doc?.approvedThrough && d <= doc.approvedThrough;

  // A submission covers the open days up to the last one with hours, today at the latest, or the whole week once it
  // is over. null: nothing new to submit.
  function submitThrough(emp, ws, doc, holidays, now = today()) {
    const end = addDays(ws, 6), done = doc?.submittedThrough || '';
    if (now > end) return end > done ? end : null;
    const last = lines(emp, ws, doc, holidays).filter(e => e.minutes > 0 && e.date <= now).map(e => e.date).sort().pop();
    return last && last > done ? last : null;
  }

  // Day closure and submission: the day's total goes to the nearest 15 minutes, the difference on its last work line.
  function roundDay(entries, d) {
    const day = entries.filter(e => e.date === d), total = worked(day);
    const diff = Math.round(total / 15) * 15 - total;
    const line = diff && day.filter(e => !e.kind && e.minutes + diff >= 0 && total + diff <= DAY_MAX).pop();
    if (line) line.minutes += diff;
    return !!line;
  }

  /* ---------- hours debt ---------- */

  // Minutes owed (negative = ahead). Counts each day from the contract start: whole past weeks, and the current week
  // up to its last submitted day. Due: the contract share of working days. Worked: every line, holidays included.
  function debt(emp, weeks, holidays, now = today()) {
    const start = startOf(emp), current = mondayOf(now);
    let total = 0;
    for (let w = mondayOf(start); w <= current; w = addDays(w, 7)) {
      const doc = weeks[w], through = w < current ? addDays(w, 6) : doc?.submittedThrough;
      if (!through) continue;
      const done = lines(emp, w, doc, holidays).filter(e => e.date >= start && e.date <= through);
      total += dueThrough(emp, doc, w, through) - worked(done);
    }
    return total;
  }
  const debtLevel = (min, emp) => (min <= 0 ? 'good' : min <= emp.contractHours * 60 ? 'warn' : 'bad');
  // Company debt limits in hours (empty = off); an employee can be exempted.
  const limitLevel = (min, emp, company) => (!company || emp.debtLimits === false ? null
    : company.debtHard != null && min >= company.debtHard * 60 ? 'hard'
    : company.debtSoft != null && min >= company.debtSoft * 60 ? 'soft' : null);

  /* ---------- leave balances ---------- */

  const BUCKETS = ['vacation', 'illness', 'free'];
  const KIND_LABEL = { vacation: 'Vacation', illness: 'Illness leave', free: 'Free hours', holiday: 'Holiday', given: 'Given day' };

  // Contract year containing `d`: from the contract start's anniversary on or before `d` to the day before the next.
  function contractYear(emp, d) {
    const s = fromISO(startOf(emp)), at = y => toISO(new Date(y, s.getMonth(), s.getDate()));
    let y = fromISO(d).getFullYear();
    if (at(y) > d) y--;
    return { from: at(y), to: addDays(at(y + 1), -1) };
  }

  // Minutes left per bucket on `now`, and the next reset. Pools: the contract's yearly vacation and illness hours
  // (valid for their contract year) and the employer's grants (valid until they expire). Each leave line takes from
  // the pool valid on its day that expires first.
  function balances(emp, weeks, grants = [], now = today()) {
    const used = Object.values(weeks).flatMap(w => w?.entries ?? []).filter(e => BUCKETS.includes(e.kind))
      .sort((a, b) => a.date.localeCompare(b.date));
    const year = contractYear(emp, now), out = { resetOn: addDays(year.to, 1) };
    for (const b of BUCKETS) {
      const pools = grants.filter(g => g.bucket === b).map(g => ({ from: '0000-01-01', to: g.expires || '9999-12-31', left: g.minutes }));
      if (b !== 'free') {
        for (let p = contractYear(emp, startOf(emp)); p.from <= addDays(now, 366); p = contractYear(emp, addDays(p.to, 1))) {
          pools.push({ ...p, left: Math.round((emp[`${b}Hours`] || 0) * 60) });
        }
      }
      pools.sort((x, y) => x.to.localeCompare(y.to));
      let over = 0;
      for (const e of used.filter(e => e.kind === b)) {
        let need = e.minutes;
        for (const p of pools) {
          if (!need || p.from > e.date || e.date > p.to) continue;
          const take = Math.min(p.left, need);
          p.left -= take;
          need -= take;
        }
        if (e.date >= year.from) over += need;
      }
      out[b] = pools.filter(p => p.from <= now && now <= p.to).reduce((s, p) => s + p.left, 0) - over;
    }
    return out;
  }

  // Day from which the employee is reminded to book the vacation left: early enough to give the notice and take it
  // all before the reset.
  function vacationReminderFrom(emp, left, resetOn, noticeDays = 0) {
    if (left <= 0) return null;
    const days = Math.ceil(left / Math.max(1, dailyShare(emp))), calendar = Math.ceil((days / workDays(emp)) * 7);
    return addDays(resetOn, -(noticeDays + calendar));
  }

  /* ---------- validation and export ---------- */

  // Validates lines sent by an employee app. Kept as sent (blank lines included) so server and client copies match.
  function cleanEntries(ws, entries) {
    if (!Array.isArray(entries) || entries.length > 500) throw new Error('entries must be a list of at most 500 lines');
    const days = new Set(weekDays(ws)), totals = {};
    return entries.map(e => {
      const ok = e && typeof e.id === 'string' && e.id.length <= 64 && days.has(e.date) &&
        Number.isInteger(e.minutes) && e.minutes >= 0 && e.minutes <= DAY_MAX &&
        typeof e.note === 'string' && e.note.length <= 2000 && (e.kind == null || BUCKETS.includes(e.kind));
      if (!ok) throw new Error('Invalid timesheet line');
      if ((totals[e.date] = (totals[e.date] || 0) + e.minutes) > DAY_MAX) throw new Error(`More than 24 h on ${e.date}`);
      return { id: e.id, date: e.date, minutes: e.minutes, note: e.note, ...(e.kind && { kind: e.kind }) };
    });
  }

  // The approved days of a week, holidays included.
  function exportJSON(emp, ws, doc, holidays) {
    const through = doc.approvedThrough || addDays(ws, 6);
    const rows = lines(emp, ws, doc, holidays).filter(e => e.date <= through && (e.minutes > 0 || e.note.trim()));
    const total = worked(rows), contract = dueThrough(emp, doc, ws, through);
    return {
      schema: 'timesheet/v1',
      employee: { id: emp.id, name: emp.name },
      weekStart: ws, weekEnd: addDays(ws, 6), approvedThrough: through, isoWeek: isoWeek(ws),
      status: doc.status, submittedAt: doc.submittedAt ?? null, reviewedAt: doc.reviewedAt ?? null,
      contractHours: toHours(contract), totalHours: toHours(total), shortfallHours: toHours(contract - total),
      entries: rows.sort((a, b) => a.date.localeCompare(b.date))
        .map(e => ({ date: e.date, hours: toHours(e.minutes), minutes: e.minutes, justification: e.note, type: e.kind || 'work' })),
    };
  }

  function toCSV(emp, ws, doc, holidays) {
    const cell = v => {
      v = String(v);
      if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`; // stop spreadsheet formula injection
      return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    };
    const j = exportJSON(emp, ws, doc, holidays);
    const rows = [['employee', 'date', 'hours', 'minutes', 'justification', 'week_start', 'iso_week', 'status', 'type'],
      ...j.entries.map(e => [emp.name, e.date, e.hours, e.minutes, e.justification, ws, j.isoWeek, j.status, e.type])];
    return '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
  }

  // "0.1.10" > "0.1.9": compares dotted version numbers part by part.
  function isNewer(a, b) {
    const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d > 0;
    }
    return false;
  }

  const slug = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '').toLowerCase() || 'employee';

  return {
    toISO, fromISO, addDays, today, mondayOf, weekDays, isDate, isWeekStart, isoWeek, weekNumber, weekLabel,
    fmt, toHours, parseHours, DAY_MAX, worked, dayTotal,
    startOf, isWorkingDay, contractMinutes, dailyShare, dueThrough, weekDue, dueSoFar, holidayLines, lines,
    weekStatus, normalizeWeek, dayLocked, dayApproved, submitThrough, roundDay,
    debt, debtLevel, limitLevel, BUCKETS, KIND_LABEL, contractYear, balances, vacationReminderFrom,
    cleanEntries, exportJSON, toCSV, slug, isNewer,
  };
});
