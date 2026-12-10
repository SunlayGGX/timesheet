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
  const isWeekStart = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && mondayOf(s) === s;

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

  // "7.5", "7,5", "7:30", "7h30", "7h", "45m", "90 min" -> minutes. null when unreadable or over 24 h.
  function parseHours(input) {
    const s = String(input).trim().toLowerCase().replace(',', '.');
    if (!s) return 0;
    let m, min = null;
    if ((m = s.match(/^(\d+(?:\.\d+)?|\.\d+)\s*h?$/))) min = Math.round(parseFloat(m[1]) * 60);
    else if ((m = s.match(/^(\d+)\s*[:h]\s*(\d{1,2})\s*m?$/)) && Number(m[2]) < 60) min = Number(m[1]) * 60 + Number(m[2]);
    else if ((m = s.match(/^(\d+)\s*m(?:in)?$/))) min = Number(m[1]);
    return min !== null && min <= 1440 ? min : null;
  }

  const worked = entries => entries.reduce((sum, e) => sum + e.minutes, 0);
  // Submitted weeks keep the contract they were submitted under.
  const contractMinutes = (profile, doc) => doc?.contractMinutes ?? Math.round(profile.contractHours * 60);

  // Hours debt in minutes: positive = owed, negative = ahead.
  // Every week since startWeek that has ended, or was submitted early, adds (contract - worked).
  function debt(profile, weeks, now = today()) {
    const counted = new Set(Object.keys(weeks).filter(w => w >= profile.startWeek && weeks[w].status !== 'draft'));
    for (let w = profile.startWeek, current = mondayOf(now); w < current; w = addDays(w, 7)) counted.add(w);
    let total = 0;
    for (const w of counted) total += contractMinutes(profile, weeks[w]) - (weeks[w] ? worked(weeks[w].entries) : 0);
    return total;
  }
  const debtLevel = (min, profile) => (min <= 0 ? 'good' : min <= profile.contractHours * 60 ? 'warn' : 'bad');

  // Minutes the employee should have worked by the end of `now` in week `ws`: the contract spread evenly over the
  // first `workingDays` days of the week, from Monday. Past weeks: the whole contract. Future weeks: nothing.
  function dueSoFar(profile, doc, ws, now = today()) {
    const days = profile.workingDays || 5;
    const elapsed = weekDays(ws).slice(0, days).filter(d => d <= now).length;
    return Math.round((contractMinutes(profile, doc) * elapsed) / days);
  }

  // Validates lines sent by an employee app. Kept as sent (blank lines included) so server and client copies match.
  function cleanEntries(ws, entries) {
    if (!Array.isArray(entries) || entries.length > 500) throw new Error('entries must be a list of at most 500 lines');
    const days = new Set(weekDays(ws));
    return entries.map(e => {
      const ok = e && typeof e.id === 'string' && e.id.length <= 64 && days.has(e.date) &&
        Number.isInteger(e.minutes) && e.minutes >= 0 && e.minutes <= 1440 &&
        typeof e.note === 'string' && e.note.length <= 2000;
      if (!ok) throw new Error('Invalid timesheet line');
      return { id: e.id, date: e.date, minutes: e.minutes, note: e.note };
    });
  }

  function exportJSON(emp, ws, doc) {
    const total = worked(doc.entries), contract = contractMinutes(emp, doc);
    return {
      schema: 'timesheet/v1',
      employee: { id: emp.id, name: emp.name },
      weekStart: ws, weekEnd: addDays(ws, 6), isoWeek: isoWeek(ws),
      status: doc.status, submittedAt: doc.submittedAt ?? null, reviewedAt: doc.reviewedAt ?? null,
      contractHours: toHours(contract), totalHours: toHours(total), shortfallHours: toHours(contract - total),
      entries: doc.entries.filter(e => e.minutes > 0 || e.note.trim()).sort((a, b) => a.date.localeCompare(b.date))
        .map(e => ({ date: e.date, hours: toHours(e.minutes), minutes: e.minutes, justification: e.note })),
    };
  }

  function toCSV(emp, ws, doc) {
    const cell = v => {
      v = String(v);
      if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`; // stop spreadsheet formula injection
      return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    };
    const j = exportJSON(emp, ws, doc);
    const rows = [['employee', 'date', 'hours', 'minutes', 'justification', 'week_start', 'iso_week', 'status'],
      ...j.entries.map(e => [emp.name, e.date, e.hours, e.minutes, e.justification, ws, j.isoWeek, j.status])];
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
    toISO, fromISO, addDays, today, mondayOf, weekDays, isWeekStart, isoWeek, weekNumber, weekLabel,
    fmt, toHours, parseHours, worked, contractMinutes, debt, debtLevel, dueSoFar, cleanEntries, exportJSON, toCSV, slug, isNewer,
  };
});
