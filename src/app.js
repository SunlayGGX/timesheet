'use strict';
const L = window.Logic;
const call = (channel, ...args) => window.api.call(channel, ...args);
const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

const P = {
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  left: '<path d="M15 18l-6-6 6-6"/>',
  right: '<path d="M9 18l6-6-6-6"/>',
  play: '<path d="M7 4.5v15l12.5-7.5z" fill="currentColor" stroke="none"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  send: '<path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 010 10h-3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0114 0M16 4a4 4 0 010 8M22 21a7 7 0 00-4-6.3"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.5-6.9A2 2 0 0016.8 4H7.2a2 2 0 00-1.7 1.1z"/>',
  settings: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 9.5V20h14V9.5"/>',
};
const ico = name => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name]}</svg>`;

const fmtH = min => `${L.fmt(min)} h`;
const terms = c => `${c.hours} h / week over ${c.workingDays} day${c.workingDays > 1 ? 's' : ''}`;
// Contract periods: "Dec 1, 2026 – Jan 31, 2027 · 40 h / week over 5 days · 80 h vacation, 16 h illness leave a year"
function contractRows(emp, removable) {
  const list = L.contracts(emp), now = L.today();
  return list.map((c, i) => {
    const end = list[i + 1] ? L.addDays(list[i + 1].from, -1) : null;
    const tag = c.from > now ? 'Upcoming' : !end || end >= now ? 'Current' : 'Ended';
    return `<div class="req" data-from="${c.from}"><span class="req-range">${end ? range(c.from, end) : `From ${longDate(c.from)}`}
      <small>${terms(c)} · ${c.vacationHours} h vacation, ${c.illnessHours} h illness leave a year</small></span>
      <span class="status s-${tag === 'Current' ? 'approved' : tag === 'Upcoming' ? 'submitted' : 'draft'}">${tag}</span>
      ${removable && i ? '<button type="button" class="btn link danger" data-act="delContract">Remove</button>' : ''}</div>`;
  }).join('');
}
const signed = min => (min > 0 ? '+' : '') + L.fmt(min);
const day = (d, opts) => L.fromISO(d).toLocaleDateString('en', opts);
const longDate = d => day(d, { month: 'short', day: 'numeric', year: 'numeric' });
const shortDay = d => day(d, { weekday: 'short' });
const range = (a, b) => (a === b ? longDate(a) : `${day(a, { month: 'short', day: 'numeric' })} – ${longDate(b)}`);
const when = iso => (iso ? new Date(iso).toLocaleString('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const initials = name => name.split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase();
const STATUS = { draft: 'Draft', submitted: 'Submitted', approved: 'Approved', rejected: 'Returned' };
const REQ = { pending: ['submitted', 'Waiting'], approved: ['approved', 'Approved'], refused: ['rejected', 'Refused'] };
const DEL = () => `<button class="del" tabindex="-1" title="Erase line${keyHint('eraseLine')}" aria-label="Erase line">${ico('x')}</button>`;
const NOTE = (v = '') => `<textarea class="cell note" data-col="n" rows="1" maxlength="2000" placeholder="${v ? '' : 'Add a line…'}" aria-label="Justification${key('newLine') ? ` (${key('newLine')}: new line)` : ''}">${esc(v)}</textarea>`;
const GHOST = () => `<td><input class="cell hours" data-col="h" placeholder="0:00" aria-label="Hours"></td><td>${NOTE()}</td><td></td>`;

let local, db = null, empId = null, ws = L.mondayOf(L.today()), online = null, pushTimer, pushing = false, lastDay = L.today(), pushError = '';
let clip = null, shownWeek = null; // copied line: { minutes, note }; week the grid last showed
const undoStack = [], redoStack = [];

const isEmployer = () => local.role === 'employer';
const profile = () => (isEmployer() ? db.employees.find(e => e.id === empId) : local.cache.employee);
const weeks = () => (isEmployer() ? db.weeks[empId] ?? {} : local.cache.weeks);
const weekDoc = (w = ws) => weeks()[w] ?? { status: 'draft', entries: [] };
const hol = () => (isEmployer() ? db.holidays : local.cache.holidays) ?? {};
const company = () => (isEmployer() ? db.settings : local.cache.company) ?? {};
const grantsOf = () => (isEmployer() ? db.grants.filter(g => g.employeeId === empId) : local.cache.grants) ?? [];
const requestsOf = () => (isEmployer() ? db.requests.filter(r => r.employeeId === empId) : local.cache.requests) ?? [];
const weekLines = (w = ws) => L.lines(profile(), w, weekDoc(w), hol());
const balancesOf = () => L.balances(profile(), weeks(), grantsOf());
const dayOpen = d => !isEmployer() && !L.dayLocked(weekDoc(), d);
const ensureWeek = (w = ws) => (local.cache.weeks[w] ??= { status: 'draft', entries: [] });
const saveLocal = () => call('local:save', local);
const goWeek = n => { ws = L.addDays(ws, n); render(); };

(async function boot() {
  for (const [id, name] of [['logo', 'clock'], ['prevBtn', 'left'], ['nextBtn', 'right'], ['settingsBtn', 'settings']]) $('#' + id).innerHTML = ico(name);
  $('#homeBtn').innerHTML = `${ico('home')}<span class="lbl">Home</span>`;
  bindChrome();
  bindGrid();
  local = await call('local:get');
  if (local.role) start(); else chooseRole();
  const updated = await call('update:result'); // started again after an update
  if (updated) toast(updated.message, updated.ok ? 'good' : 'bad', 10000);
  window.api.onQuit(async () => { // closing from the dialog or the tray icon: the timer's time goes in the sheet first
    if (local?.timer) stopTimer();
    await saveLocal();
    clearTimeout(pushTimer);
    if (local?.role === 'employee') await pushDirty();
    call('quit');
  });
  window.api.onUpdateAvailable(v => toast(`Timesheet ${v} is available: Settings → Updates.`, 'good', 10000));
  window.api.onUpdateDone(r => { toast(r.message, r.ok ? 'good' : 'bad', 10000); const m = $('.update-msg'); if (m) m.textContent = ''; }); // update cancelled while open
})();

async function start() {
  if (isEmployer()) {
    db = await call('db:get');
    window.api.onDbChanged(reloadDb);
    window.api.onLive(live => { db.live = live; renderLive(); });
    render(); // Home: no employee picked
    checkLimits();
  } else {
    for (const [w, doc] of Object.entries(local.cache.weeks)) L.normalizeWeek(doc, w); // weeks saved by 0.0.x
    window.api.onRemote((kind, data) => (kind === 'snapshot' ? applySnapshot(data) : setOnline({ online: true, offline: false, denied: 'denied' }[data])));
    window.api.onAskSubmit(askedToSubmit);
    closeDays();
    render();
    if (local.server) call('events:start'); else openConnect(true);
    setInterval(tick, 1000);
    tick();
    checkLimits();
  }
}

async function reloadDb() {
  db = await call('db:get');
  if (!db.employees.some(e => e.id === empId)) empId = null; // deleted: back Home
  render();
  checkLimits();
}

/* ---------- rendering ---------- */

const atHome = () => isEmployer() && !empId; // the employer's Home page, not an employee's weeks

function render() {
  renderHeader();
  $('#home').hidden = !atHome();
  $('#summary').hidden = atHome();
  if (atHome()) {
    $('#goalbar').hidden = $('#gridwrap').hidden = true;
    $('#banner').innerHTML = '';
    return renderHome();
  }
  renderGoal();
  renderSummary();
  renderBanner();
  renderGrid();
}

function renderHeader() {
  const emp = isEmployer();
  $('#weekRange').textContent = L.weekLabel(ws);
  $('#weekNo').textContent = `Week ${L.weekNumber(ws)}`;
  $('#todayBtn').hidden = ws === L.mondayOf(L.today());
  $('#roleTag').hidden = !emp;
  $('#homeBtn').hidden = $('#reviewBtn').hidden = !emp;
  $('#homeBtn').classList.toggle('on', atHome());
  $('.weeknav').hidden = atHome();
  $('#prevBtn').title = `Previous week${keyHint('prevWeek')}`;
  $('#nextBtn').title = `Next week${keyHint('nextWeek')}`;
  $('#syncBtn').hidden = $('#timer').hidden = emp;
  renderDebt();
  if (emp) {
    $('#empPick').hidden = !db.employees.length;
    $('#empPick').innerHTML = `<option value="" disabled${empId ? '' : ' selected'}>Employee…</option>` +
      db.employees.map(e => `<option value="${esc(e.id)}"${e.id === empId ? ' selected' : ''}>${esc(e.name)}</option>`).join('');
    const n = pendingReviews().length + pendingRequests().length;
    $('#reviewBtn').innerHTML = `${ico('inbox')}<span class="lbl">To review</span>${n ? `<span class="badge">${n}</span>` : ''}`;
  } else {
    renderTimer();
    renderSync();
  }
}

function renderDebt() {
  const p = profile(), el = $('#debt');
  el.hidden = !p;
  if (!p) return;
  const d = L.debt(p, weeks(), hol()), lim = L.limitLevel(d, p, company()), c = company();
  el.className = `chip debt ${lim === 'hard' ? 'bad' : lim === 'soft' ? 'warn' : L.debtLevel(d, p)}`;
  el.innerHTML = `<span class="dot"></span><span class="lbl">Hours debt</span><b>${signed(d)} h</b>`;
  el.title = `${d > 0 ? 'Hours owed' : d < 0 ? 'Hours ahead of contract' : 'Even with contract'} since the contract start (${longDate(L.startOf(p))}).\n` +
    'Past weeks count in full; the current week counts its submitted days.\n' +
    (c.debtSoft != null || c.debtHard != null ? `Company limits: ${c.debtSoft != null ? `warning at ${c.debtSoft} h` : ''}${c.debtSoft != null && c.debtHard != null ? ', ' : ''}${c.debtHard != null ? `hard limit at ${c.debtHard} h` : ''}${p.debtLimits === false ? ' (not applied to this employee)' : ''}.`
      : 'Green: ahead · Orange: less than one week owed · Red: more than one week owed.');
}

function renderGoal() {
  const el = $('#goalbar'), p = profile();
  el.hidden = !p;
  if (!p) return;
  const g = weekDoc().goals?.week ?? {}, mine = isEmployer() ? 'employer' : 'employee';
  const parts = goalParts(g), lines = items => (items.length > 1 ? items.map(x => `• ${x}`) : items).join('\n');
  el.innerHTML = `${ico('flag')}<b>Week goals</b>` +
    (parts.length ? `<span class="goal-text">${parts.map(([label, items]) => `<span class="goal-part"><small>${esc(label)}</small><span>${esc(lines(items))}</span></span>`).join('')}</span>` : '<span class="muted">None set</span>') +
    (L.isPastWeek(ws) ? '' : `<span class="spacer"></span><button class="btn link" data-act="weekGoal">${g[mine] ? 'Edit your goals' : 'Set your goals'}</button>`);
  const box = el.querySelector('.goal-text');
  // Full text as a tooltip only when it overflows its 4 lines; checked on hover since a resize changes that.
  if (box) box.onmouseenter = () => { box.title = box.scrollHeight > box.clientHeight ? parts.map(([label, items]) => `${label}: ${items.join(' · ')}`).join('\n') : ''; };
}
// Both sides' goals of a week or a day, to show: [[whose, goals]], without the empty ones.
const goalParts = g => [[isEmployer() ? 'You' : 'Employer', L.goalItems(g?.employer)], [isEmployer() ? profile().name : 'You', L.goalItems(g?.employee)]].filter(([, items]) => items.length);

function renderSummary() {
  const el = $('#summary'), p = profile();
  $('#gridwrap').hidden = !p;
  if (!p) { // employee only: the employer is on Home without one
    el.innerHTML = `<div class="empty">${ico('clock')}<b>Not connected</b><span>Connect to your employer to load your contract and start logging hours.</span><button class="btn primary" data-act="connect">Connect</button></div>`;
    return;
  }
  const doc = weekDoc(), total = L.worked(weekLines()), contract = L.weekDue(p, ws), left = contract - total;
  const pct = contract ? Math.min(100, (total / contract) * 100) : 0, today = L.today(), current = L.mondayOf(today);
  // This week only: where she stands against the contract spread over her working days, up to the end of today.
  let pace = '';
  if (ws === current && (doc.submittedThrough || '') < today) {
    const days = L.currentContract(p).workingDays, wd = L.weekDays(ws), due = L.dueSoFar(p, ws), diff = L.worked(weekLines().filter(e => e.date <= today)) - due;
    const span = days > 1 ? `${shortDay(wd[0])}–${shortDay(wd[days - 1])}` : shortDay(wd[0]);
    pace = ` · <span class="tx-${diff < 0 ? 'warn' : 'good'}" title="Target by the end of today: ${fmtH(due)} (${fmtH(L.dailyShare(p, today))} per working day, ${span})">${
      diff < 0 ? `${fmtH(-diff)} behind schedule` : diff > 0 ? `${fmtH(diff)} ahead of schedule` : 'on schedule'}</span>`;
  }
  const b = balancesOf(), free = b.free || grantsOf().some(g => g.bucket === 'free');
  el.innerHTML = `
    <div class="sum-hours">
      <div class="sum-total"><b>${L.fmt(total)}</b><span>of ${fmtH(contract)}${isEmployer() ? ` · ${esc(p.name)}` : ''}</span>${isEmployer() ? `<span data-live="${esc(p.id)}">${liveTag(p.id)}</span>` : ''}</div>
      <div class="progress${left <= 0 ? ' done' : ''}"><i style="width:${pct}%"></i></div>
      <div class="sum-sub">${left > 0 ? `${fmtH(left)} ${ws < current ? 'short' : 'left to complete the week'}` : left < 0 ? `${fmtH(-left)} over contract` : 'Contract hours complete'}${pace}</div>
      <div class="bal" title="Leave left until ${longDate(b.resetOn)}, the contract anniversary. Granted hours last until their expiry date.">${ico('sun')}
        Vacation <b>${fmtH(b.vacation)}</b> · Illness leave <b>${fmtH(b.illness)}</b>${free ? ` · Free hours <b>${fmtH(b.free)}</b>` : ''}<span class="muted"> left · resets ${longDate(b.resetOn)}</span>${isEmployer() ? '' : '<button class="btn link" data-act="leave">Contract and vacation requests</button>'}</div>
    </div>
    <div class="sum-status"><span class="status s-${doc.status}">${STATUS[doc.status]}</span><span class="sum-meta">${statusMeta(doc)}</span></div>
    <div class="sum-actions">${summaryButtons(doc)}</div>`;
}

function statusMeta(doc) {
  const queued = !isEmployer() && local.dirty[ws], end = L.addDays(ws, 6);
  if (doc.status === 'submitted') {
    return queued ? 'Will be sent when your employer is reachable'
      : `Through ${shortDay(doc.submittedThrough)} · sent ${when(doc.submittedAt)}${doc.approvedThrough ? ` · approved through ${shortDay(doc.approvedThrough)}` : ''}`;
  }
  if (doc.status === 'approved') return doc.approvedThrough < end ? `Through ${shortDay(doc.approvedThrough)} · later days still open` : `Approved ${when(doc.reviewedAt)}`;
  if (doc.status === 'rejected') return `Returned ${when(doc.reviewedAt)}${doc.approvedThrough ? ` · approved through ${shortDay(doc.approvedThrough)}` : ''}`;
  if (isEmployer()) return 'Not submitted yet';
  return queued ? (online === true ? 'Saving…' : 'Saved on this computer') : 'All changes saved';
}

function summaryButtons(doc) {
  if (isEmployer()) {
    const n = lateWeeks(profile()).length, late = n ? `<button class="btn" data-act="late">${n} not submitted</button>` : '';
    if (doc.status === 'submitted') return `${late}<button class="btn" data-act="return">${ico('undo')} Return…</button><button class="btn good" data-act="approve">${ico('check')} Approve through ${shortDay(doc.submittedThrough)}</button>`;
    return late + (doc.approvedThrough ? `<button class="btn" data-act="return">${ico('undo')} Reopen…</button>` : '');
  }
  const out = [], through = L.submitThrough(profile(), ws, doc, hol());
  if (doc.status === 'submitted') out.push(`<button class="btn" data-act="recall">${ico('undo')} Recall</button>`);
  if (through) out.push(`<button class="btn primary" data-act="submit" title="Submits every open day up to ${day(through, { weekday: 'long' })}. Later days stay open.">${ico('send')} ${doc.status === 'rejected' ? 'Resubmit' : 'Submit'} through ${shortDay(through)}</button>`);
  else if (doc.approvedThrough >= L.addDays(ws, 6)) out.push(`<span class="locked">${ico('lock')} Locked</span>`);
  else if (!out.length) out.push(`<button class="btn primary" disabled>${ico('send')} Submit</button>`);
  return out.join('');
}

function renderBanner() {
  const doc = weekDoc(), p = profile(), out = [];
  if (p) {
    const d = L.debt(p, weeks(), hol()), lim = L.limitLevel(d, p, company());
    if (lim) {
      const c = company(), limit = lim === 'hard' ? c.debtHard : c.debtSoft, who = isEmployer() ? `${esc(p.name)}'s hours debt` : 'Your hours debt';
      const tail = isEmployer() ? (lim === 'hard' ? 'Time to act.' : 'Keep an eye on it.') : lim === 'hard' ? 'Your employer has been notified.' : 'Plan extra hours to catch up.';
      out.push(`<div class="banner ${lim === 'hard' ? 'bad' : ''}">${ico('alert')}<div><b>${who} is ${fmtH(d)}</b>, past the ${lim === 'hard' ? 'hard limit' : 'warning limit'} of ${limit} h. ${tail}</div></div>`);
    }
    if (doc.status === 'rejected') {
      out.push(`<div class="banner">${ico('undo')}<div><b>${isEmployer() ? 'Returned to employee' : 'Returned by your employer'}</b>${doc.comment ? ` — “${esc(doc.comment)}”` : ''}${isEmployer() ? '' : '<div class="muted">Fix the open days below, then resubmit.</div>'}</div></div>`);
    }
  }
  $('#banner').innerHTML = out.join('');
}

function renderGrid() {
  const grid = $('#grid'), p = profile();
  if (!p) return;
  const doc = weekDoc(), today = L.today(), h = hol(), auto = L.holidayLines(p, ws, doc, h);
  const a = document.activeElement;
  const focus = grid.contains(a) && a.dataset.col
    ? { id: a.closest('tr').dataset.id, date: a.closest('tbody').dataset.date, col: a.dataset.col, sel: [a.selectionStart, a.selectionEnd] }
    : null;
  let html = `<colgroup><col class="c-day"><col class="c-hours"><col><col class="c-x"></colgroup>
    <thead><tr><th>Day</th><th class="r">Hours</th><th>Justification</th><th></th></tr></thead>`;
  for (const d of L.weekDays(ws)) {
    const open = dayOpen(d), dayAuto = auto.filter(e => e.date === d);
    const rows = doc.entries.filter(e => e.date === d && (e.minutes || e.note.trim() || e.kind || e.id === focus?.id));
    const lines = [
      ...dayAuto.map(e => [` data-auto="${esc(e.id)}"`, readLine(e, false)]),
      ...rows.map(e => [` data-id="${esc(e.id)}"${timing(e) ? ' class="timing"' : ''}`, open && !e.kind ? editLine(e) : readLine(e, open && e.kind !== 'vacation')]),
    ];
    if (open) lines.push([' class="ghost"', GHOST()]);
    if (!lines.length) lines.push(['', '<td class="ro r muted">—</td><td class="ro"></td><td></td>']);
    const total = L.worked([...rows, ...dayAuto]), weekend = L.fromISO(d).getDay() % 6 === 0;
    const g = doc.goals?.days?.[d] ?? {};
    const tip = [h[d] && `${h[d].kind === 'given' ? 'Given day' : 'Holiday'}: ${h[d].name}`, ...goalParts(g).map(([label, items]) => `${label} (goals): ${items.join(' · ')}`)].filter(Boolean).join('\n');
    const state = L.dayApproved(doc, d) ? ['approved', 'Approved'] : L.dayLocked(doc, d) ? ['pending', 'Submitted'] : null;
    const dayCell = `<td class="day-cell" rowspan="${lines.length}"${tip ? ` title="${esc(tip)}"` : ''}>
      <div class="dname">${shortDay(d)}${d === today ? '<span class="today-pill">Today</span>' : ''}${g.employer || g.employee ? `<span class="goal-dot">${ico('flag')}</span>` : ''}</div>
      <div class="ddate">${day(d, { month: 'short', day: 'numeric' })}</div>
      ${h[d] ? `<div class="hname">${esc(h[d].name)}</div>` : ''}
      <div class="dtot${total > L.DAY_MAX ? ' over' : ''}" data-d="${d}">${total ? fmtH(total) : ''}</div>
      ${state ? `<div class="dstate ${state[0]}">${state[1]}</div>` : ''}</td>`;
    const cls = ['day', d === today && 'today', weekend && 'weekend', h[d] && 'holiday', !open && !isEmployer() && 'closed'].filter(Boolean).join(' ');
    html += `<tbody class="${cls}" data-date="${d}">` + lines.map(([attr, l], i) => `<tr${attr}>${i ? '' : dayCell}${l}</tr>`).join('') + '</tbody>';
  }
  grid.innerHTML = html;
  if (shownWeek !== ws) { $('#gridwrap').scrollTop = 0; shownWeek = ws; } // a new week starts at its top
  if (focus) {
    const row = focus.id ? `tr[data-id="${CSS.escape(focus.id)}"]` : `tbody[data-date="${focus.date}"] tr.ghost`;
    const el = grid.querySelector(`${row} [data-col="${focus.col}"]`);
    el?.focus();
    el?.setSelectionRange(...focus.sel);
  }
}
const editLine = e => (timing(e)
  ? `<td><input class="cell hours" data-col="h" value="${L.fmt(timerMinutes())}" aria-label="Hours, counted by the timer" readonly title="Counted by the timer: stop it to change this time"></td><td>${NOTE(e.note)}</td><td></td>`
  : `<td><input class="cell hours" data-col="h" value="${L.fmt(e.minutes)}" aria-label="Hours"></td><td>${NOTE(e.note)}</td><td>${DEL()}</td>`);
const kindTag = e => (e.kind ? `<span class="kind k-${e.kind}">${L.KIND_LABEL[e.kind]}</span>` : '');
function readLine(e, erasable) {
  const label = L.KIND_LABEL[e.kind] ?? '', text = label && e.note.startsWith(label) ? e.note.slice(label.length).replace(/^ — /, '') : e.note;
  return `<td class="ro r num">${L.fmt(e.minutes)}</td><td class="ro note-ro">${kindTag(e)}${esc(text) || (e.kind ? '' : '<span class="muted">—</span>')}</td><td>${erasable ? DEL() : ''}</td>`;
}

function renderDayTotals() {
  const all = weekLines();
  for (const el of document.querySelectorAll('.dtot')) {
    const m = L.dayTotal(all, el.dataset.d);
    el.textContent = m ? fmtH(m) : '';
    el.classList.toggle('over', m > L.DAY_MAX);
  }
}

/* ---------- spreadsheet editing ---------- */

const afterEdit = () => { markDirty(ws); renderSummary(); renderDebt(); renderDayTotals(); };

function bindGrid() {
  const grid = $('#grid');
  grid.addEventListener('input', e => {
    const inp = e.target, tr = inp.closest('tr'), d = tr.parentElement.dataset.date, doc = ensureWeek();
    let entry = doc.entries.find(x => x.id === tr.dataset.id);
    if (entry && timing(entry)) { // only its note is open (its time is the timer's); not an undo step either
      const note = (local.timer.note = inp.value);
      timerEdit(ws, w => { const x = w.entries.find(y => y.id === entry.id); if (x) x.note = note; });
      renderTimer();
      return afterEdit();
    }
    if (!inp.dataset.cp) { checkpoint(); inp.dataset.cp = '1'; } // one undo step per field edit
    if (!entry) { // typing in the blank line turns it into a real line and adds a new blank one below
      entry = { id: crypto.randomUUID(), date: d, minutes: 0, note: '' };
      doc.entries.push(entry);
      tr.dataset.id = entry.id;
      tr.classList.remove('ghost');
      tr.lastElementChild.innerHTML = DEL();
      const ghost = document.createElement('tr');
      ghost.className = 'ghost';
      ghost.innerHTML = GHOST();
      tr.after(ghost);
      tr.parentElement.querySelector('.day-cell').rowSpan++;
      for (const x of tr.querySelectorAll('[placeholder]')) x.placeholder = x.dataset.col === 'h' ? '0:00' : '';
    }
    if (inp.dataset.col === 'n') entry.note = inp.value;
    else {
      const m = L.parseHours(inp.value), room = L.DAY_MAX - (L.dayTotal(weekLines(), d) - entry.minutes);
      inp.classList.toggle('invalid', m === null || m > room);
      if (m !== null && m <= room) entry.minutes = m;
    }
    afterEdit();
  });
  grid.addEventListener('focusin', e => {
    delete e.target.dataset.cp;
    if (e.target.dataset?.col === 'h') e.target.dataset.was = L.parseHours(e.target.value) ?? 0;
  });
  grid.addEventListener('focusout', e => {
    const inp = e.target;
    if (inp.dataset?.col !== 'h') return;
    const entry = weekDoc().entries.find(x => x.id === inp.closest('tr').dataset.id);
    if (!entry) return;
    // Typing "25" passes through a valid "2": never keep a half-typed value, go back to what the cell held before.
    if (inp.classList.contains('invalid')) {
      toast(L.parseHours(inp.value) === null ? `“${inp.value.trim()}” isn't a valid number of hours. Use 0 to 24, like 7:30 or 7.5.`
        : "A day can't have more than 24 h (holidays and leave included).", 'bad');
      entry.minutes = Number(inp.dataset.was) || 0;
      afterEdit();
    }
    inp.value = L.fmt(entry.minutes);
    inp.classList.remove('invalid');
  });
  grid.addEventListener('keydown', e => {
    const inp = e.target, col = inp.dataset?.col;
    if (!col) return;
    const tr = inp.closest('tr'), d = tr.parentElement.dataset.date;
    if (pressed(e, 'newLine') && col === 'n') { // a new line inside the justification
      e.preventDefault();
      inp.setRangeText('\n', inp.selectionStart, inp.selectionEnd, 'end');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (pressed(e, 'eraseLine') && tr.dataset.id
      && (e.ctrlKey || e.altKey || e.metaKey || (inp.selectionStart === inp.selectionEnd && inp.selectionEnd === inp.value.length))) {
      e.preventDefault(); // a plain key erases only with nothing after the caret, else it keeps its job in the field
      eraseLine(tr.dataset.id, col);
    } else if ((e.key === 'Enter' || e.key === 'Tab') && !e.altKey && !e.ctrlKey) {
      e.preventDefault();
      nextField(inp, e.shiftKey ? -1 : 1);
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.altKey && !e.ctrlKey) {
      const v = inp.value, at = inp.selectionStart; // inside a multi-line justification, arrows move between its lines
      if (col === 'n' && (e.key === 'ArrowDown' ? v.indexOf('\n', at) >= 0 : v.lastIndexOf('\n', at - 1) >= 0)) return;
      e.preventDefault();
      focusDay(d, e.key === 'ArrowDown' ? 1 : -1, col);
    }
  });
  grid.addEventListener('click', e => {
    const tr = e.target.closest('.del')?.closest('tr');
    if (tr) eraseLine(tr.dataset.id);
  });
  grid.addEventListener('contextmenu', dayMenu);
}

// Enter/Tab: hours -> justification -> hours of the next line of the same day; past the day's blank line, the next day.
function nextField(inp, dir) {
  const tb = inp.closest('tbody'), fields = [...tb.querySelectorAll('[data-col]')], next = fields[fields.indexOf(inp) + dir];
  if (next) { next.focus(); next.select(); } else focusDay(tb.dataset.date, dir, dir > 0 ? 'h' : 'n');
}

// Arrow keys: the blank line of the next (or previous) open day, in the next week past Sunday.
function focusDay(d, dir, col) {
  for (let i = 1; i <= 14; i++) {
    const target = L.addDays(d, dir * i);
    if (L.mondayOf(target) !== ws) { ws = L.mondayOf(target); render(); }
    const el = $(`#grid tbody[data-date="${target}"] tr.ghost [data-col="${col}"]`);
    if (el) { el.focus(); return el.select(); }
  }
}

function eraseLine(id, col) {
  const doc = ensureWeek(), e = doc.entries.find(x => x.id === id);
  if (!e || !dayOpen(e.date) || e.kind === 'vacation') return;
  if (timing(e)) return toast('The timer is counting this line. Stop it first.', 'warn');
  checkpoint();
  doc.entries = doc.entries.filter(x => x !== e);
  markDirty(ws);
  render();
  if (col) $(`#grid tbody[data-date="${e.date}"] tr.ghost [data-col="${col}"]`)?.focus();
}

function pasteLine(d, target) {
  if (target && timing(target)) return toast('The timer is counting this line. Stop it first.', 'warn');
  const room = L.DAY_MAX - L.dayTotal(weekLines(), d) + (target?.minutes ?? 0);
  if (clip.minutes > room) return toast('That would put more than 24 h on this day.', 'bad');
  checkpoint();
  if (target) Object.assign(target, clip);
  else ensureWeek().entries.push({ id: crypto.randomUUID(), date: d, ...clip });
  markDirty(ws);
  render();
}

// Completes the day up to its contract share with illness leave or free hours, within what is left.
function fillLeave(d, kind) {
  const p = profile(), doc = ensureWeek(), have = L.dayTotal(weekLines(), d), left = balancesOf()[kind];
  const minutes = Math.min(L.dailyShare(p, d) - have, left, L.DAY_MAX - have);
  if (!L.isWorkingDay(p, d)) return toast('This is not one of your working days.', 'warn');
  if (left <= 0) return toast(`No ${L.KIND_LABEL[kind].toLowerCase()} left.`, 'warn');
  if (minutes <= 0) return toast('This day already has its hours.', 'warn');
  checkpoint();
  doc.entries.push({ id: crypto.randomUUID(), date: d, minutes, note: L.KIND_LABEL[kind], kind });
  markDirty(ws);
  render();
  toast(`${fmtH(minutes)} of ${L.KIND_LABEL[kind].toLowerCase()} added to ${day(d, { weekday: 'long' })}`, 'good');
}

function dayMenu(e) {
  const tb = e.target.closest('tbody.day');
  if (!tb || !profile()) return;
  e.preventDefault();
  const d = tb.dataset.date, tr = e.target.closest('tr'), doc = weekDoc(), p = profile();
  const entry = doc.entries.find(x => x.id === tr?.dataset.id) ?? L.holidayLines(p, ws, doc, hol()).find(x => x.id === tr?.dataset.auto);
  const open = dayOpen(d), items = [];
  if (!isEmployer()) {
    if (entry) items.push(['Copy line', () => { clip = { minutes: entry.minutes, note: entry.note }; toast('Line copied'); }]);
    if (clip && open && (tr?.classList.contains('ghost') || (entry && !entry.kind))) items.push(['Paste line', () => pasteLine(d, entry)]);
    if (entry && open && !entry.auto && entry.kind !== 'vacation') items.push(['Erase line', () => eraseLine(entry.id), key('eraseLine')]);
    if (entry && open && !entry.kind && d === L.today()) items.push(['Resume timer on this task', () => resumeTimer(entry)]);
    if (items.length) items.push('-');
  }
  items.push(['Day goals…', () => editGoal(d), L.isPastWeek(ws) && 'Past week', L.isPastWeek(ws)]);
  if (!isEmployer()) {
    const b = balancesOf(), work = L.isWorkingDay(p, d), weekDay = L.isWeekDay(company(), d); // leave: weekdays only
    items.push('-',
      ['Fill with illness leave', () => fillLeave(d, 'illness'), `${fmtH(b.illness)} left`, !open || !work || !weekDay || b.illness <= 0],
      ['Fill with free hours', () => fillLeave(d, 'free'), `${fmtH(b.free)} left`, !open || !work || !weekDay || b.free <= 0],
      ...(d >= vacationEarliest() ? [['Request vacation for this day…', () => requestVacation(d, d), !weekDay && 'Weekdays only', !weekDay],
        ['Request vacation for this week…', () => requestVacation(ws, L.addDays(ws, 6)), !weekDay && 'Weekdays only', !weekDay]] : []));
  }
  const edit = editItems(e.target);
  contextMenu(e.clientX, e.clientY, edit.length ? [...edit, '-', ...items] : items);
}

// Undo/redo: whole-week snapshots of this computer's copy, taken before each change.
function checkpoint(w = ws) {
  undoStack.push({ w, doc: structuredClone(ensureWeek(w)) });
  if (undoStack.length > 100) undoStack.shift();
  redoStack.length = 0;
}
// Timer changes (its line created, its note, its total) are not undo steps: they go into every saved snapshot too, so
// undo and redo pass over them. To take one back, the user edits or erases the line.
function timerEdit(w, fn) {
  fn(ensureWeek(w));
  for (const s of [...undoStack, ...redoStack]) if (s.w === w) fn(s.doc);
}
function undo(redo) {
  const [from, to] = redo ? [redoStack, undoStack] : [undoStack, redoStack];
  const step = from.at(-1);
  if (!step) return toast(redo ? 'Nothing to redo' : 'Nothing to undo');
  document.activeElement?.blur();
  const cur = ensureWeek(step.w);
  if ((cur.submittedThrough || '') !== (step.doc.submittedThrough || '')) {
    undoStack.length = redoStack.length = 0;
    return toast("Can't undo past a submission or a review.", 'warn');
  }
  from.pop();
  to.push({ w: step.w, doc: structuredClone(cur) });
  // vacation lines come from the employer: keep the current ones
  cur.entries = [...step.doc.entries.filter(e => e.kind !== 'vacation'), ...cur.entries.filter(e => e.kind === 'vacation')];
  if (!L.isPastWeek(step.w)) cur.goals = step.doc.goals;
  markDirty(step.w);
  ws = step.w;
  render();
}

// Every change is written to this computer first, then queued for the employer.
function markDirty(w, now = false) {
  local.dirty[w] = (local.dirty[w] || 0) + 1;
  saveLocal();
  renderSync();
  clearTimeout(pushTimer);
  pushTimer = setTimeout(pushDirty, now ? 0 : 1200);
}

// Day closure: past open days go to the nearest 15 minutes.
function closeDays() {
  const today = L.today();
  for (const [w, doc] of Object.entries(local.cache.weeks)) {
    let changed = false;
    for (const d of L.weekDays(w)) if (d < today && !L.dayLocked(doc, d)) changed = L.roundDay(doc.entries, d) || changed;
    if (changed) markDirty(w);
  }
}

async function editGoal(date) {
  const w = ws, id = empId, mine = isEmployer() ? 'employer' : 'employee', doc = weekDoc();
  const text = await goalsModal(date ? `Goals for ${day(date, { weekday: 'long', month: 'short', day: 'numeric' })}` : `Goals for week ${L.weekNumber(w)}`,
    isEmployer() ? `${profile().name} sees your goals and can add their own.` : 'Your employer sees your goals too.',
    L.goalItems((date ? doc.goals?.days?.[date] : doc.goals?.week)?.[mine]), date ? null : L.addDays(w, -7));
  if (text === null) return;
  if (isEmployer()) {
    const r = await call('db:goal', id, w, date, text);
    if (r.error) toast(r.error, 'bad');
    return reloadDb();
  }
  if (L.isPastWeek(w)) return toast("The goals of a past week can't be changed.", 'bad'); // the week ended while the dialog was open
  checkpoint(w);
  const own = ensureWeek(w);
  own.goals ??= { week: { employer: '', employee: '' }, days: {} };
  (date ? (own.goals.days[date] ??= { employer: '', employee: '' }) : own.goals.week).employee = text;
  markDirty(w);
  render();
}

// List of goals, one field each. lastWeek: its goals, both sides', show above, read-only, each with a button to carry it over.
// Resolves to the goals as stored (one per line), null when cancelled.
function goalsModal(title, hint, items, lastWeek) {
  const row = (v = '') => `<div class="goal-row"><input maxlength="500" value="${esc(v)}" aria-label="Goal" placeholder="Type a goal"><button type="button" class="icon-btn" data-act="del" title="Remove this goal" aria-label="Remove this goal">${ico('trash')}</button></div>`;
  const last = lastWeek ? goalParts(weekDoc(lastWeek).goals?.week) : [];
  return new Promise(resolve => {
    const { el, close } = modal(`<h2>${esc(title)}</h2><p class="muted">${esc(hint)}</p>
      ${lastWeek ? `<h3>Previous week (week ${L.weekNumber(lastWeek)})</h3><div class="goal-last">${last.flatMap(([label, list]) => list.map(x =>
        `<div class="goal-row"><span><small>${esc(label)}</small>${esc(x)}</span><button type="button" class="btn sm" data-act="carry" data-goal="${esc(x)}"></button></div>`)).join('') || '<div class="empty-sm">No goals that week.</div>'}</div>
      <h3>Your goals</h3>` : ''}
      <div class="goal-list">${(items.length ? items : ['']).map(row).join('')}</div>
      <button type="button" class="btn sm" data-act="add">${ico('plus')} Add a goal</button>
      <div class="err"></div>
      <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" data-act="save">Save goals</button></div>`, { wide: true, onClose: () => resolve(null) });
    const list = el.querySelector('.goal-list'), values = () => [...list.querySelectorAll('input')].map(i => i.value.trim()).filter(Boolean);
    const add = (v, after) => {
      if (after) after.insertAdjacentHTML('afterend', row(v)); else list.insertAdjacentHTML('beforeend', row(v));
      (after?.nextElementSibling ?? list.lastElementChild).querySelector('input').focus();
    };
    const refresh = () => { // a goal already in the list can't be carried over twice
      const have = values();
      for (const b of el.querySelectorAll('[data-act=carry]')) { b.disabled = have.includes(b.dataset.goal); b.textContent = b.disabled ? 'In your goals' : 'Carry over'; }
    };
    const save = () => {
      const text = values().join('\n');
      if (text.length > L.GOAL_MAX) return (el.querySelector('.err').textContent = `Too long: ${text.length} characters, ${L.GOAL_MAX} at most for all your goals.`);
      resolve(text);
      close();
    };
    el.oninput = refresh;
    el.onkeydown = e => { if (e.key === 'Enter' && e.target.matches('.goal-list input')) { e.preventDefault(); add('', e.target.closest('.goal-row')); } };
    el.onclick = e => {
      const b = e.target.closest('[data-act]'), act = b?.dataset.act;
      if (act === 'save') return save();
      if (act === 'add') add('');
      if (act === 'del') { b.closest('.goal-row').remove(); (list.querySelector('input') ?? el).focus(); }
      if (act === 'carry') {
        for (const r of list.querySelectorAll('.goal-row')) if (!r.querySelector('input').value.trim()) r.remove();
        add(b.dataset.goal);
      }
      if (act) refresh();
    };
    refresh();
    list.querySelector('input').focus();
  });
}

/* ---------- header controls ---------- */

function bindChrome() {
  $('#prevBtn').onclick = () => goWeek(-7);
  $('#nextBtn').onclick = () => goWeek(7);
  $('#todayBtn').onclick = () => { ws = L.mondayOf(L.today()); render(); };
  $('#weekLabel').onclick = () => { const p = $('#datePick'); p.value = ws; p.showPicker(); };
  $('#datePick').onchange = e => { if (e.target.value) { ws = L.mondayOf(e.target.value); render(); } };
  $('#empPick').onchange = e => { empId = e.target.value; render(); };
  $('#homeBtn').onclick = () => { empId = null; render(); };
  $('#settingsBtn').onclick = () => (isEmployer() ? openEmployerSettings() : openEmployeeSettings());
  $('#reviewBtn').onclick = e => openQueue(e.currentTarget);
  $('#homeReview').onclick = ev => queueClick(ev, () => {});
  $('#homeTimers').onclick = ev => queueClick(ev, () => {});
  $('#homePeople').onclick = peopleClick;
  $('#syncBtn').onclick = () => (!local.server || online === 'denied' ? openConnect(false) : call('events:start'));
  $('#goalbar').onclick = e => { if (e.target.closest('[data-act=weekGoal]')) editGoal(null); };
  $('#summary').onclick = e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    ({
      submit: submitWeek, recall: recallWeek,
      approve: () => review('approved'), return: () => review('rejected'),
      connect: () => openConnect(false),
      leave: () => openLeave(e.target.closest('[data-act]')),
      late: () => openLate(e.target.closest('[data-act]'), profile()),
    })[act]?.();
  };
  addEventListener('contextmenu', e => {
    if (e.defaultPrevented) return; // the grid's day menu, which has these items too
    const items = editItems(e.target);
    if (items.length) { e.preventDefault(); contextMenu(e.clientX, e.clientY, items); }
  });
  addEventListener('keydown', onShortcut);
}

/* ---------- employee: sync with the employer ---------- */

const gridSig = () => JSON.stringify([ws, weekDoc(), L.weekDays(ws).map(d => hol()[d]), profile() && L.contracts(profile())]); // the contract decides holiday lines

function afterRemote(before) {
  renderHeader();
  renderGoal();
  renderSummary();
  renderBanner(); // debt limits and exemptions can change without the week changing
  if (gridSig() !== before) renderGrid();
}

// The employer pushed fresh data (also the first message after connecting = the pull).
// It replaces the local copy, except weeks with local changes not sent yet: those are pushed next.
function applySnapshot(snap) {
  const before = gridSig();
  for (const [w, doc] of Object.entries(snap.weeks)) {
    if (local.dirty[w]) continue;
    const old = local.cache.weeks[w];
    if (old?.status === 'submitted' && doc.status !== 'submitted') notifyReview(w, doc);
    local.cache.weeks[w] = doc;
  }
  for (const r of snap.requests ?? []) {
    const old = (local.cache.requests ?? []).find(x => x.id === r.id);
    if (old?.status === 'pending' && r.status !== 'pending') notifyRequest(r);
  }
  Object.assign(local.cache, { employee: snap.employee, holidays: snap.holidays ?? {}, grants: snap.grants ?? [], requests: snap.requests ?? [], company: snap.company ?? {} });
  setOnline(true);
  saveLocal();
  afterRemote(before);
  checkLimits();
  pushDirty();
}

// Sends each week changed on this computer: its lines, its goals and how far it is submitted.
async function pushDirty() {
  if (pushing || !local.server || online === 'denied' || !Object.keys(local.dirty).length) return;
  pushing = true;
  const before = gridSig();
  let editedMeanwhile = false;
  try {
    for (const [w, rev] of Object.entries(local.dirty)) {
      const doc = local.cache.weeks[w];
      const r = await call('remote', 'PUT', `/api/weeks/${w}`, { entries: doc.entries, submittedThrough: doc.submittedThrough ?? null, goals: doc.goals });
      if (r.offline) { setOnline(false); break; }
      if (r.status === 401) { setOnline('denied'); break; }
      if (r.status !== 200) {
        const msg = r.body?.error || `Server error ${r.status}`;
        if (msg !== pushError) toast(`Week ${L.weekNumber(w)} not sent: ${msg}`, 'bad', 8000);
        pushError = msg;
        break;
      }
      pushError = '';
      if (r.body.ignored) toast(`Some days of week ${L.weekNumber(w)} were already approved, so your changes to them were not applied.`, 'warn');
      if (r.body.goalsIgnored) toast(`Week ${L.weekNumber(w)} is over, so your changes to its goals were not applied.`, 'warn', 8000);
      if (local.dirty[w] === rev) { local.cache.weeks[w] = r.body.week; delete local.dirty[w]; } else editedMeanwhile = true;
      setOnline(true);
    }
  } finally {
    pushing = false;
    await saveLocal();
    afterRemote(before);
    if (Object.keys(local.dirty).length && online !== 'denied') {
      clearTimeout(pushTimer);
      pushTimer = setTimeout(pushDirty, editedMeanwhile ? 1200 : 15000);
    }
  }
}

function setOnline(v) { online = v; renderSync(); }

function renderSync() {
  const el = $('#syncBtn'), waiting = Object.keys(local.dirty).length;
  const [cls, text, title] =
    !local.server ? ['off', 'Not connected', 'Click to connect to your employer']
    : online === 'denied' ? ['bad', 'Access denied', 'Your connection code is no longer valid. Click to enter a new one.']
    : online === false ? ['off', waiting ? `Offline · ${waiting} to send` : 'Offline', 'Everything is saved on this computer and will be sent when your employer is reachable. Click to retry now.']
    : waiting ? ['busy', 'Syncing…', '']
    : online ? ['good', 'Synced', `Connected to ${local.server.url}. Changes from your employer appear live.`]
    : ['busy', 'Connecting…', ''];
  el.className = `sync ${cls}`;
  el.title = title;
  el.innerHTML = `<span class="dot"></span><span class="lbl">${text}</span>`;
}

function notifyReview(w, doc) {
  const ok = doc.status === 'approved';
  const title = `Week ${L.weekNumber(w)} ${ok ? 'approved' : 'returned'}`;
  new Notification(title, { body: ok ? `Your timesheet for ${L.weekLabel(w)} was approved through ${day(doc.approvedThrough, { weekday: 'long' })}.` : doc.comment || 'Your employer asked for changes.' });
  toast(title, ok ? 'good' : 'warn');
}

function notifyRequest(r) {
  const ok = r.status === 'approved', title = `Vacation ${ok ? 'approved' : 'refused'}: ${range(r.from, r.to)}`;
  new Notification(title, { body: ok ? `${fmtH(r.filled ?? 0)} of vacation added to your timesheet.` : r.comment || 'Your employer refused the request.' });
  toast(title, ok ? 'good' : 'warn', 6000);
}

// Company debt limits: warn both sides once a day; past the hard limit, a Windows notification too.
function checkLimits() {
  const people = isEmployer() ? db.employees.map(e => [e, db.weeks[e.id] ?? {}]) : local.cache.employee ? [[local.cache.employee, local.cache.weeks]] : [];
  const seen = (local.notified ??= {}), c = company();
  for (const [p, wk] of people) {
    const d = L.debt(p, wk, hol()), lim = L.limitLevel(d, p, c), key = `${p.id}:${lim}`;
    if (!lim || seen[key] === L.today()) continue;
    seen[key] = L.today();
    saveLocal();
    const title = `${isEmployer() ? `${p.name}'s hours debt` : 'Your hours debt'} passed the ${lim === 'hard' ? 'hard' : 'warning'} limit`;
    const body = `${fmtH(d)} owed · limit ${lim === 'hard' ? c.debtHard : c.debtSoft} h`;
    if (lim === 'hard') new Notification(title, { body });
    toast(`${title}: ${body}`, lim === 'hard' ? 'bad' : 'warn', 8000);
  }
  if (!isEmployer()) remindVacation();
}

// Once a day, when the vacation left needs booking now to be taken before the reset (with the notice period).
function remindVacation() {
  const p = local.cache.employee;
  if (!p || local.vacationReminded === L.today()) return;
  const b = L.balances(p, local.cache.weeks, local.cache.grants ?? []), notice = local.cache.company?.vacationNoticeDays ?? 14;
  const from = L.vacationReminderFrom(p, b.vacation, b.resetOn, notice);
  if (!from || L.today() < from) return;
  local.vacationReminded = L.today();
  saveLocal();
  toast(`You still have ${fmtH(b.vacation)} of vacation to take before ${longDate(b.resetOn)}. Requests need ${notice} days' notice.`, 'warn', 10000);
}

// The last day a submission of week `w` would cover. null, after saying why, when there is nothing to submit or the timer counts there.
function submittable(w) {
  const through = L.submitThrough(profile(), w, weekDoc(w), hol()), t = local.timer;
  if (!through) toast('Nothing new to submit: fill a day first.', 'warn');
  else if (t && t.date <= through && L.mondayOf(t.date) === w) toast('Stop the timer before submitting that day.', 'warn');
  else return through;
  return null;
}
const openFrom = (w, doc) => (doc.submittedThrough ? L.addDays(doc.submittedThrough, 1) : w);
const openDays = (w, doc, through) => L.weekDays(w).filter(d => d >= openFrom(w, doc) && d <= through);

async function submitWeek() {
  const w = ws, p = profile(), doc = ensureWeek(w), through = submittable(w);
  if (!through) return;
  const from = openFrom(w, doc), days = openDays(w, doc, through), rounded = structuredClone(doc.entries);
  for (const d of days) L.roundDay(rounded, d);
  const all = L.lines(p, w, { ...doc, entries: rounded }, hol());
  const total = L.worked(all.filter(e => days.includes(e.date))), due = L.dueThrough(p, w, through) - L.dueThrough(p, w, L.addDays(from, -1));
  const left = due - total, end = L.addDays(w, 6);
  const ok = await confirmModal(`Submit ${days.length > 1 ? `${shortDay(from)} to ${shortDay(through)}` : day(through, { weekday: 'long' })}?`, `
    <p><b>${fmtH(total)}</b> logged for ${range(from, through)} · ${fmtH(due)} due.</p>
    <p>${left > 0 ? `<span class="tx-warn">${fmtH(left)} short</span> — added to your hours debt.` : left < 0 ? `<span class="tx-good">${fmtH(-left)} over</span> — taken off your hours debt.` : 'Exactly your contract hours.'}</p>
    <p class="muted">Each day is rounded to the nearest 15 minutes. These days are locked until your employer reviews them; you can recall them before then.${through < end ? ' Later days of the week stay open for your next submission.' : ''}${online === true ? '' : ' You are offline: it will be sent as soon as your employer is reachable.'}</p>`, `${ico('send')} Submit`);
  if (ok) submitDays(w, through);
}

function submitDays(w, through) {
  const doc = ensureWeek(w);
  for (const d of openDays(w, doc, through)) L.roundDay(doc.entries, d);
  undoStack.length = redoStack.length = 0; // a submission can't be undone, only recalled
  Object.assign(doc, { submittedThrough: through, submittedAt: new Date().toISOString(), rejected: false });
  doc.status = L.weekStatus(doc);
  markDirty(w, true);
  render();
  toast(online === true ? 'Timesheet submitted' : 'Timesheet submitted on this computer — it will be sent once you are back online', 'good');
}

// The employer asks for past weeks: one Windows dialog at a time, one per week.
let asks = Promise.resolve();
const asked = new Set();
function askedToSubmit(w) {
  if (asked.has(w)) return;
  asked.add(w);
  asks = asks.then(() => answerAsk(w)).catch(() => {}).finally(() => asked.delete(w));
}
async function answerAsk(w) {
  const week = profile() && L.unsubmitted(profile(), weeks(), hol()).find(u => u.ws === w);
  if (!week) return; // submitted meanwhile
  const answer = await call('askSubmit', `Your employer asks for your timesheet of ${L.weekLabel(w)}. Can you submit it?`,
    `Week ${L.weekNumber(w)}: ${fmtH(week.minutes)} logged, ${fmtH(week.due)} due.\n\nSubmitted days are locked until your employer reviews them.`);
  if (answer === 2) return;
  const through = answer === 0 && submittable(w);
  if (through) return submitDays(w, through);
  ws = w; // Check first, or it can't be submitted as is
  render();
  call('show');
}

function recallWeek() {
  const doc = ensureWeek(ws);
  if (doc.approvedThrough) doc.submittedThrough = doc.approvedThrough;
  else { delete doc.submittedThrough; delete doc.submittedAt; }
  doc.status = L.weekStatus(doc);
  undoStack.length = redoStack.length = 0;
  markDirty(ws, true);
  render();
  toast('Days recalled — you can edit them again');
}

/* ---------- employee: timer ---------- */

function renderTimer() {
  const t = local.timer, p = t?.pausedAt;
  $('#timer').innerHTML = t
    ? `<div class="timer running${p ? ' paused' : ''}" title="${esc(t.note)}"><span class="rec"></span><span class="t-note">${esc(t.note)}</span><b class="t-time" id="tTime">${elapsed(t)}</b><button class="stop pause" id="pauseBtn" title="${p ? 'Resume' : 'Pause'}${keyHint('pause')}" aria-label="${p ? 'Resume timer' : 'Pause timer'}">${ico(p ? 'play' : 'pause')}</button><button class="stop" id="stopBtn" title="${t.lineId ? 'Stop and update the line' : `Stop and add to ${day(t.date, { weekday: 'long' })}`}" aria-label="Stop timer">${ico('stop')}</button></div>`
    : `<button class="btn timer-start" id="startBtn"${profile() ? '' : ' disabled'}>${ico('play')}<span class="lbl">Start timer</span></button>`;
  $('#startBtn')?.addEventListener('click', e => openTimerPop(e.currentTarget));
  $('#pauseBtn')?.addEventListener('click', pauseTimer);
  $('#stopBtn')?.addEventListener('click', stopTimer);
}

// The line a resumed timer counts on: its time is locked until the timer stops and writes the total back.
const timing = e => !!local.timer?.lineId && local.timer.lineId === e.id;
const timerMinutes = () => Math.floor(L.timerMs(local.timer) / 60000);

// Counts on a line of today from its time; created = the line was made by Start timer (removed if stopped within a minute).
function resumeTimer(entry, created = false) {
  if (local.timer) return toast('Stop the timer on what you were doing before resuming another task.', 'bad', 5000);
  local.timer = { start: Date.now() - entry.minutes * 60000, date: entry.date, note: entry.note, lineId: entry.id, ...(created && { created }) };
  saveLocal();
  render();
  tick();
}

function pauseTimer() {
  const t = local.timer;
  if (t.pausedAt) { t.start += Date.now() - t.pausedAt; delete t.pausedAt; }
  else t.pausedAt = Date.now();
  saveLocal();
  renderTimer();
  tick();
}

const pad2 = n => String(n).padStart(2, '0');
function elapsed(t) {
  const s = Math.floor(L.timerMs(t) / 1000);
  return `${Math.floor(s / 3600)}:${pad2(Math.floor(s / 60) % 60)}:${pad2(s % 60)}`;
}

function tick() {
  const t = local.timer, el = $('#tTime');
  if (t && el) el.textContent = elapsed(t);
  const line = $('#grid tr.timing [data-col="h"]');
  if (t && line) line.value = L.fmt(timerMinutes());
  document.title = t ? `${t.pausedAt ? '❚❚' : '●'} ${elapsed(t).slice(0, -3)} · ${t.note} — Timesheet` : 'Timesheet';
  if (L.today() !== lastDay) { // midnight: yesterday is closed
    lastDay = L.today();
    closeDays();
    render();
    checkLimits();
  }
}

function openTimerPop(anchor) {
  const today = L.today(), doc = local.cache.weeks[L.mondayOf(today)];
  if (L.dayLocked(doc, today)) return toast('Today is already submitted. Recall it to log more time.', 'warn');
  const { el, close } = popover(anchor, `
    <form class="timer-pop">
      <label for="tNote">What are you working on?</label>
      <input id="tNote" maxlength="2000" placeholder="e.g. Client call — Project Aurora" autocomplete="off">
      <div class="pop-actions"><span class="hint">Added to today's sheet now; its time fills in when you stop.</span><button class="btn primary sm">${ico('play')} Start</button></div>
    </form>`);
  const input = el.querySelector('input');
  input.focus();
  el.querySelector('form').onsubmit = e => {
    e.preventDefault();
    if (!input.value.trim()) return input.focus();
    const w = L.mondayOf(today), entry = { id: crypto.randomUUID(), date: today, minutes: 0, note: input.value.trim() };
    close();
    timerEdit(w, d => d.entries.push({ ...entry }));
    markDirty(w);
    resumeTimer(entry, true);
  };
}

function stopTimer() {
  const t = local.timer, w = L.mondayOf(t.date), line = t.lineId && local.cache.weeks[w]?.entries.find(x => x.id === t.lineId);
  local.timer = null;
  renderTimer();
  tick();
  // shortcut: a session crossing midnight is booked entirely on the day it started; split it if that matters.
  const room = L.DAY_MAX - L.dayTotal(L.lines(profile(), w, local.cache.weeks[w], hol()), t.date) + (line?.minutes ?? 0);
  const minutes = Math.min(room, Math.round(L.timerMs(t) / 60000)), when = day(t.date, { weekday: 'long' });
  if (minutes < 1 && (!line || t.created)) { // a line Start timer made for nothing goes away again
    if (line) { timerEdit(w, d => { d.entries = d.entries.filter(x => x.id !== line.id); }); markDirty(w); } else saveLocal();
    render();
    return toast(room < 1 ? 'That day already has 24 h — nothing recorded.' : 'Less than a minute — nothing recorded.');
  }
  // a line lost meanwhile (a timer from before 0.2.8) comes back as a new one
  const entry = line || { id: crypto.randomUUID(), date: t.date, minutes, note: t.note };
  timerEdit(w, d => { const x = d.entries.find(y => y.id === entry.id); if (x) x.minutes = minutes; else d.entries.push({ ...entry, minutes }); });
  markDirty(w);
  ws = w;
  render();
  document.querySelector(`tr[data-id="${entry.id}"]`)?.classList.add('flash');
  toast(t.created || !line ? `${fmtH(minutes)} added to ${when}` : `Line updated: ${fmtH(minutes)} on ${when}`, 'good');
}

/* ---------- employee: leave ---------- */

const vacationEarliest = () => L.addDays(L.today(), company().vacationNoticeDays ?? 14);

function requestVacation(from, to) {
  const notice = company().vacationNoticeDays ?? 14, earliest = vacationEarliest(), b = balancesOf();
  const { el, close } = modal(`
    <h2>Request vacation</h2>
    <p class="muted">Your employer approves or refuses it. Approved days are filled with vacation hours automatically. Requests need ${notice} days' notice: the first day can be ${longDate(earliest)} at the earliest.</p>
    <form>
      <div class="row2">
        <label class="field"><span>First day</span><input id="vFrom" type="date" min="${earliest}" value="${from < earliest ? earliest : from}" required></label>
        <label class="field"><span>Last day</span><input id="vTo" type="date" min="${earliest}" value="${to < earliest ? earliest : to}" required></label>
      </div>
      <label class="field"><span>Note for your employer (optional)</span><input id="vNote" maxlength="500" autocomplete="off"></label>
      <p class="hint">Vacation left: <b>${fmtH(b.vacation)}</b> until ${longDate(b.resetOn)}. Holidays and days you don't work are not counted.</p>
      <div class="err"></div>
      <div class="modal-actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Send request</button></div>
    </form>`);
  el.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const body = { from: el.querySelector('#vFrom').value, to: el.querySelector('#vTo').value, note: el.querySelector('#vNote').value };
    const err = msg => (el.querySelector('.err').textContent = msg);
    if (body.to < body.from) return err('The last day is before the first day.');
    const r = await call('remote', 'POST', '/api/requests', body);
    if (r.offline) return err(`You need to be connected to your employer to send a request. ${r.error}`);
    if (r.status !== 201) return err(r.body?.error || `Server error ${r.status}`);
    local.cache.requests = [...(local.cache.requests ?? []).filter(x => x.id !== r.body.id), r.body]; // the live push may have added it already
    saveLocal();
    close();
    toast('Vacation request sent', 'good');
  };
}

const requestRows = (list, cancel) => list.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(r => `
  <div class="req" data-id="${esc(r.id)}">
    <span class="req-range">${range(r.from, r.to)}${r.note ? `<small>${esc(r.note)}</small>` : ''}</span>
    ${r.comment ? `<small class="muted">“${esc(r.comment)}”</small>` : ''}
    <span class="status s-${REQ[r.status][0]}">${REQ[r.status][1]}</span>
    ${cancel && r.status === 'pending' ? '<button class="btn link" data-act="cancelReq">Cancel</button>' : ''}
  </div>`).join('') || '<div class="empty-sm">No vacation requests.</div>';

/* ---------- employee: connection & settings ---------- */

function openConnect(first) {
  const { el, close } = modal(`
    <h2>Connect to your employer</h2>
    <p class="muted">Paste the connection code your employer sent you. It looks like <code>https://OFFICE-PC:4780#…</code></p>
    <form>
      <label class="field"><span>Connection code</span><input id="code" spellcheck="false" autocomplete="off" autofocus></label>
      <div class="err"></div>
      <div class="modal-actions">
        ${first ? '<button type="button" class="btn link" data-act="role">I\'m the employer</button><span class="spacer"></span><button type="button" class="btn" data-close>Later</button>' : '<button type="button" class="btn" data-close>Cancel</button>'}
        <button class="btn primary" id="connBtn">Connect</button>
      </div>
    </form>`); // never locked: Settings (updates, theme) stay reachable before connecting
  el.querySelector('[data-act=role]')?.addEventListener('click', switchRole);
  el.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const btn = el.querySelector('#connBtn');
    btn.disabled = true;
    btn.textContent = 'Connecting…';
    const err = await connect(el.querySelector('#code').value);
    btn.disabled = false;
    btn.textContent = 'Connect';
    if (err) el.querySelector('.err').textContent = err;
    else { close(); render(); toast(`Connected as ${local.cache.employee.name}`, 'good'); }
  };
}

async function connect(code) {
  const bad = "That doesn't look like a connection code. Copy the whole line your employer sent.";
  let u;
  try { u = new URL(code.trim()); } catch { return bad; }
  if (u.protocol === 'http:') return 'This code is from an older Timesheet. Ask your employer to update Timesheet to 0.0.4 or later and send you your code again.';
  // https://HOST:PORT#<token>.<fingerprint of the employer's certificate>
  const [token = '', fingerprint = ''] = decodeURIComponent(u.hash.slice(1)).split('.');
  if (u.protocol !== 'https:' || token.length < 8 || fingerprint.length !== 43) return bad;
  const creds = { url: u.origin, token, fingerprint };
  const r = await call('remote', 'GET', '/api/me', null, creds);
  if (r.offline) return r.error;
  if (r.status !== 200) return r.body?.error || `Server error ${r.status}`;
  // shortcut: connecting as a different employee drops the previous account's unsynced lines; fine for one person per PC.
  if (local.cache.employee?.id !== r.body.employee.id) { local.cache = { employee: null, weeks: {} }; local.dirty = {}; }
  local.cache.employee = r.body.employee;
  local.server = creds;
  online = null;
  await saveLocal();
  call('events:start'); // pulls the full copy, then receives live pushes
  return null;
}

const THEMES = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']];
const themePicker = () => `<h3>Appearance</h3><div class="seg" role="radiogroup" aria-label="Theme">${THEMES.map(([v, label]) =>
  `<button type="button" role="radio" data-theme="${v}" aria-checked="${(local.theme || 'system') === v}">${label}</button>`).join('')}</div>`;
function pickTheme(e) {
  const b = e.target.closest('[data-theme]');
  if (!b) return;
  local.theme = b.dataset.theme;
  saveLocal();
  for (const x of b.parentElement.children) x.setAttribute('aria-checked', x === b);
}

// Settings block shared by both roles: check GitHub for a newer release and install it, automatic updates, going back to
// the previous version (filled by backupsRow: only when its installer is saved). The welcome screen only checks.
const updateBlock = (full = true) => `<h3>Updates</h3><div class="update-row"><button class="btn sm" data-act="update">Check for updates</button><span class="update-msg muted"></span></div>
  ${full ? `<label class="check"><input type="checkbox" data-act="autoUpdate"${local.autoUpdate === false ? '' : ' checked'}><span>Install updates automatically <small class="muted">at a quiet moment: in the background with the computer idle, or when you quit</small></span></label>
  <div class="update-row revert-row" hidden></div>` : ''}`;
async function backupsRow(el) {
  const b = await call('update:backups'), row = el.querySelector('.revert-row');
  if (!row || !b.older.length) return;
  row.hidden = false;
  row.innerHTML = `<button class="btn sm" data-act="revert" data-v="${esc(b.older[0])}" data-from="${esc(b.current)}">Go back to version ${esc(b.older[0])}…</button><span class="hint">If this version doesn't work for you. Your timesheets and settings are kept.</span>`;
}
let updateInfo = null;
async function updateClick(e, el) {
  const act = e.target.closest('[data-act]')?.dataset.act;
  const msg = () => el.querySelector('.update-msg') ?? $('#toasts'); // the settings dialog may be replaced by a confirmation
  if (act === 'getUpdate') return call('update:open');
  if (act === 'installUpdate') return installUpdate(msg);
  if (act === 'autoUpdate') { local.autoUpdate = e.target.checked; return saveLocal(); }
  if (act === 'revert') {
    const { v, from } = e.target.closest('[data-v]').dataset;
    if (!await confirmModal(`Go back to Timesheet ${esc(v)}?`, `<p>Timesheet closes, removes version ${esc(from)}, installs ${esc(v)} and reopens. Your timesheets and settings are kept.</p>
      <p class="muted">Automatic updates skip ${esc(from)} and install the next newer version when it comes out.</p>`, 'Go back')) return;
    toast(`Going back to ${v}: Timesheet closes and reopens in a moment.`, 'good', 10000);
    return call('update:revert');
  }
  if (act !== 'update') return;
  msg().textContent = 'Checking…';
  const r = (updateInfo = await call('update:check'));
  msg().innerHTML = r.error ? esc(r.error) : !r.newer ? `You have the latest version (${esc(r.current)}).`
    : r.mode === 'download' ? `Version ${esc(r.latest)} is available (you have ${esc(r.current)}). <button class="btn link" data-act="getUpdate">Download the installer</button>`
    : `Version ${esc(r.latest)} is available (you have ${esc(r.current)}). <button class="btn link" data-act="installUpdate">Install update</button>
       <span class="hint">${r.mode !== 'silent' ? 'This update adds setup options.' : r.perUser ? 'Timesheet closes, updates and reopens by itself.'
         : 'Windows asks for permission once; Timesheet then closes, updates and reopens by itself.'}</span>`;
}

async function installUpdate(msg) {
  const r = updateInfo;
  if (r.mode === 'wizard' && !await confirmModal(`Update to ${esc(r.latest)}?`, `
    <p><b>This update won't be a silent restart.</b> It adds setup options since your version:</p>
    <ul>${r.options.map(o => `<li>${esc(o)}</li>`).join('')}</ul>
    <p class="muted">The installer opens on these options only; everything else you chose is kept. Timesheet closes when the update installs and reopens after. Cancelling the installer leaves your current version as it is.</p>`, 'Open the installer')) return;
  const status = text => { const m = msg(); if (m.id !== 'toasts') m.textContent = text; };
  window.api.onUpdateProgress(pct => status(pct >= 0 ? `Downloading… ${pct}%` : 'Downloading…'));
  status('Downloading…');
  const res = await call('update:install');
  if (res.error) { status(''); return toast(res.error, 'bad', 8000); }
  if (res.opened) { status('Installer opened.'); return toast('Installer opened: Timesheet closes when the update installs.', 'good', 6000); }
  status(r.perUser ? 'Installing… Timesheet closes, updates and reopens.' : 'Installing… Allow the change when Windows asks; Timesheet then closes, updates and reopens.');
}

// Contract, leave left and vacation requests: opened from the leave line under the week's hours.
function openLeave(anchor) {
  const p = local.cache.employee, b = balancesOf(), c = L.currentContract(p);
  const { el, close } = popover(anchor, `
    <div class="pop-title">Your contract</div>
    <dl class="kv"><dt>Name</dt><dd>${esc(p.name)}</dd><dt>Weekly hours</dt><dd>${terms(c)}</dd>
      <dt>Employed since</dt><dd>${longDate(L.startOf(p))}</dd>
      <dt>Vacation / illness leave</dt><dd>${c.vacationHours} h / ${c.illnessHours} h a year</dd>
      <dt>Left until ${longDate(b.resetOn)}</dt><dd>${fmtH(b.vacation)} vacation · ${fmtH(b.illness)} illness leave${b.free ? ` · ${fmtH(b.free)} free hours` : ''}</dd></dl>
    <p class="hint">Set by your employer. Right-click a day to fill it with illness leave or free hours, or to request vacation.</p>
    ${L.contracts(p).length > 1 ? `<div class="pop-title">Contracts</div><div class="reqs">${contractRows(p, false)}</div>` : ''}
    <div class="pop-title">Vacation requests</div>
    <div class="reqs" id="myReqs">${requestRows(local.cache.requests ?? [], true)}</div>
    <div class="modal-actions"><button class="btn" data-act="request">Request vacation…</button></div>`, { wide: true });
  el.onclick = async e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'request') { close(); requestVacation(vacationEarliest(), vacationEarliest()); }
    if (act === 'cancelReq') {
      const id = e.target.closest('[data-id]').dataset.id, r = await call('remote', 'DELETE', `/api/requests/${id}`);
      if (r.offline) return toast('You need to be connected to cancel a request.', 'warn');
      if (r.status !== 200) return toast(r.body?.error || `Server error ${r.status}`, 'bad');
      local.cache.requests = local.cache.requests.filter(x => x.id !== id);
      saveLocal();
      el.querySelector('#myReqs').innerHTML = requestRows(local.cache.requests, true);
      toast('Request cancelled');
    }
  };
}

function openEmployeeSettings() {
  const st = !local.server ? ['off', 'Not connected'] : online === true ? ['good', `Connected to <code>${esc(local.server.url)}</code>`]
    : online === 'denied' ? ['bad', 'Connection code no longer valid'] : ['off', `Can't reach <code>${esc(local.server.url)}</code> right now`];
  const { el } = modal(`
    <h2>Settings</h2>
    <h3>Connection</h3>
    <div class="status-line ${st[0]}"><span class="dot"></span><span>${st[1]}</span></div>
    <p class="hint">Everything you do is saved on this computer first and sent to your employer when connected.</p>
    ${themePicker()}
    ${keysBlock()}
    ${updateBlock()}
    <div class="modal-actions"><button class="btn link" data-act="role">Switch role…</button><span class="spacer"></span><button class="btn" data-act="code">Change connection code</button><button class="btn primary" data-close autofocus>Done</button></div>`, { wide: true });
  backupsRow(el);
  el.onclick = async e => {
    pickTheme(e);
    keysClick(e, el);
    updateClick(e, el);
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'code') openConnect(false);
    if (act === 'role') switchRole();
  };
}

/* ---------- keyboard shortcuts ---------- */

// One combination per action, rebound in Settings. local.keys holds only what differs from the default; '' = no shortcut.
const KEYS = { // id: [group, label, default, role (none = both)]
  pause: ['Timer', 'Pause / resume the timer', 'Space', 'employee'],
  undo: ['Editing', 'Undo', 'Ctrl+Z', 'employee'],
  redo: ['Editing', 'Redo', 'Ctrl+Y', 'employee'],
  cut: ['Editing', 'Cut', 'Ctrl+X'],
  copy: ['Editing', 'Copy', 'Ctrl+C'],
  paste: ['Editing', 'Paste', 'Ctrl+V'],
  newLine: ['Editing', 'New line in a justification', 'Alt+Enter', 'employee'],
  eraseLine: ['Editing', 'Erase the line', 'Delete', 'employee'],
  prevWeek: ['Navigation', 'Previous week', 'Alt+Left'],
  nextWeek: ['Navigation', 'Next week', 'Alt+Right'],
};
const NATIVE = { cut: 'Ctrl+X', copy: 'Ctrl+C', paste: 'Ctrl+V' }; // Chromium does these itself
const key = id => local?.keys?.[id] ?? KEYS[id][2];
const keyHint = id => (key(id) ? ` (${key(id)})` : '');
const myKeys = () => Object.keys(KEYS).filter(id => !KEYS[id][3] || KEYS[id][3] === local.role);
const comboOf = L.comboOf;
const pressed = (e, id) => !!key(id) && comboOf(e) === key(id);

function onShortcut(e) {
  if (!local || e.defaultPrevented) return; // the grid already handled it (new line, erase line)
  const combo = comboOf(e), id = myKeys().find(k => key(k) === combo);
  if (!id) { if (Object.values(NATIVE).includes(combo)) e.preventDefault(); return; } // a native edit key the user moved or removed
  if (NATIVE[id] === combo) return; // Chromium copies, cuts and pastes on its own default keys
  const edit = id in NATIVE, plain = !e.ctrlKey && !e.altKey && !e.metaKey && !/^F\d+$/.test(e.code);
  if (!edit && !$('#modal').hidden) return;
  if (plain && e.target.closest('input, textarea, select, button, a, [contenteditable]')) return; // there the key types or presses
  const run = { pause: local.timer && (() => !e.repeat && pauseTimer()), undo: () => undo(false), redo: () => undo(true), prevWeek: () => goWeek(-7), nextWeek: () => goWeek(7) }[id]
    ?? (edit && (() => call('edit', id)));
  if (!run) return;
  e.preventDefault();
  run();
}

function setKey(id, combo) {
  const keys = (local.keys ??= {});
  for (const other in KEYS) if (other !== id && combo && key(other) === combo) { keys[other] = ''; toast(`${combo} no longer does “${KEYS[other][1]}”.`); }
  keys[id] = combo;
  for (const k in keys) if (keys[k] === KEYS[k][2]) delete keys[k];
  saveLocal();
}

// Settings section shared by both roles, folded by default.
const keyRows = () => myKeys().map((id, i, all) => `${KEYS[id][0] !== KEYS[all[i - 1]]?.[0] ? `<h4>${KEYS[id][0]}</h4>` : ''}
  <div class="key-row"><span>${KEYS[id][1]}</span><button type="button" class="btn sm kbd" data-key="${id}">${esc(key(id) || 'None')}</button><button type="button" class="icon-btn" data-unbind="${id}" title="Remove the shortcut" aria-label="Remove the shortcut of ${KEYS[id][1]}"${key(id) ? '' : ' disabled'}>${ico('x')}</button></div>`).join('');
const keysBlock = () => `<details class="keys"><summary>Keyboard shortcuts</summary>
  <p class="hint">Click a shortcut and press the keys you want; Escape cancels. A key without Ctrl or Alt does nothing while you type in a field.</p>
  <div class="key-list">${keyRows()}</div><button type="button" class="btn link" data-act="resetKeys">Reset to defaults</button></details>`;
function keysClick(e, el) {
  const b = e.target.closest('button');
  const refresh = id => { el.querySelector('.key-list').innerHTML = keyRows(); render(); if (id) el.querySelector(`[data-key="${id}"]`).focus(); };
  if (b?.dataset.unbind) { setKey(b.dataset.unbind, ''); refresh(); }
  if (b?.dataset.act === 'resetKeys') { delete local.keys; saveLocal(); refresh(); }
  if (!b?.dataset.key) return;
  const id = b.dataset.key, done = () => { b.onkeydown = b.onblur = null; refresh(id); };
  b.textContent = 'Press keys…';
  b.onblur = () => { b.onkeydown = b.onblur = null; b.textContent = key(id) || 'None'; };
  b.onkeydown = k => {
    k.preventDefault(); // also keeps Space and Enter from pressing the button again
    k.stopPropagation(); // Escape must not close Settings
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(k.key)) return; // wait for the key itself
    if (k.key !== 'Escape') setKey(id, comboOf(k));
    done();
  };
}

/* ---------- employer ---------- */

const pendingReviews = () => db.employees
  .flatMap(e => Object.entries(db.weeks[e.id] ?? {}).filter(([, d]) => d.status === 'submitted').map(([w]) => ({ e, w })))
  .sort((a, b) => a.w.localeCompare(b.w));
const lateWeeks = e => L.unsubmitted(e, db.weeks[e.id] ?? {}, db.holidays);
const pendingRequests = () => db.requests.filter(r => r.status === 'pending').sort((a, b) => a.from.localeCompare(b.from));
const connCode = e => `https://${db.address}:${db.settings.port}#${e.token}.${db.fingerprint}`;
const empBalances = e => L.balances(e, db.weeks[e.id] ?? {}, db.grants.filter(g => g.employeeId === e.id));
// Vacation hours a request would use: the contract share of each working day in range, holidays excluded.
function requestHours(e, r) {
  let n = 0; // minutes
  for (let d = r.from; d <= r.to; d = L.addDays(d, 1)) if (L.isWorkingDay(e, d) && L.isWeekDay(db.settings, d) && !db.holidays[d]) n += L.dailyShare(e, d);
  return n;
}

// Submitted weeks and vacation requests: the header's To review popover and the Home page's card.
function queueHtml() {
  const items = pendingReviews(), reqs = pendingRequests();
  return (items.map(({ e, w }) => {
    const d = db.weeks[e.id][w];
    return `<button class="qitem" data-e="${esc(e.id)}" data-w="${w}">
      <span class="avatar sm">${esc(initials(e.name))}</span>
      <span class="qtext"><b>${esc(e.name)}</b><small>Week ${L.weekNumber(w)} · through ${day(d.submittedThrough, { weekday: 'short', month: 'short', day: 'numeric' })}</small></span>
      <span class="qh">${fmtH(L.worked(L.lines(e, w, d, db.holidays).filter(x => x.date <= d.submittedThrough && x.date > (d.approvedThrough || ''))))}</span>
    </button>`;
  }).join('') || `<div class="empty-sm">${ico('check')} No timesheets waiting.</div>`) +
    (reqs.length ? `<div class="pop-title">Vacation requests</div>` + reqs.map(r => {
      const e = db.employees.find(x => x.id === r.employeeId), b = empBalances(e), need = requestHours(e, r);
      return `<div class="qitem rq" data-r="${esc(r.id)}">
        <span class="avatar sm">${esc(initials(e.name))}</span>
        <span class="qtext"><b>${esc(e.name)}</b><small>${range(r.from, r.to)} · ${fmtH(need)} of ${fmtH(b.vacation)} left${r.note ? ` · ${esc(r.note)}` : ''}</small></span>
        <button class="btn sm" data-act="refuse">Refuse</button><button class="btn sm good" data-act="grant">Approve</button>
      </div>`;
    }).join('') : '');
}

// An employee's past weeks not submitted yet. Click: opens the week. Right-click: asks the employee for it.
function openLate(anchor, e) {
  const { el, close } = popover(anchor, `<div class="pop-title">${esc(e.name)} · not submitted yet</div>${lateWeeks(e).map(u => `
    <button class="qitem" data-e="${esc(e.id)}" data-w="${u.ws}"><span class="qtext"><b>${L.weekLabel(u.ws)}</b><small>Week ${L.weekNumber(u.ws)}${
      db.weeks[e.id]?.[u.ws]?.status === 'rejected' ? ' · returned' : db.weeks[e.id]?.[u.ws]?.submittedThrough ? ' · partly submitted' : ''}</small></span>
      <span class="qh">${L.fmt(u.minutes)} of ${fmtH(u.due)}</span></button>`).join('') || `<div class="empty-sm">${ico('check')} Everything is submitted.</div>`}
    <p class="hint">Right-click a week to ask ${esc(e.name)} to submit it.</p>`, { wide: true });
  el.onclick = ev => queueClick(ev, close);
  el.oncontextmenu = ev => {
    const w = ev.target.closest('.qitem')?.dataset.w;
    if (!w) return;
    ev.preventDefault();
    contextMenu(ev.clientX, ev.clientY, [['Ask to submit', async () => {
      const r = await call('db:askSubmit', e.id, w);
      toast(r.error ?? `${e.name} was asked to submit week ${L.weekNumber(w)}`, r.error ? 'warn' : 'good', 5000);
    }, !db.live[e.id] && 'Not connected', !db.live[e.id]]]);
  };
}

// Timers right now, as the connected employees report them.
const LIVE = { running: ['on', 'Timer on'], paused: ['warn', 'Timer paused'], off: ['off', 'No timer'], old: ['off', 'Timer unknown', 'This employee has a Timesheet older than 0.6.0'] };
function liveTag(id) {
  const [cls, text, title = ''] = LIVE[db.live[id]] ?? ['off', 'Not connected', "Their Timesheet is closed or can't reach this computer, so the timer isn't known"];
  return `<span class="kind k-${cls}" title="${esc(title)}">${text}</span>`;
}
function renderLive() {
  for (const el of document.querySelectorAll('[data-live]')) el.innerHTML = liveTag(el.dataset.live);
  const on = db.employees.filter(e => db.live[e.id] === 'running');
  $('#homeTimers').innerHTML = `<div class="card-head"><h2>Timer on now${on.length ? ` (${on.length})` : ''}</h2></div>${on.map(e => `
    <button class="qitem" data-e="${esc(e.id)}" data-w="${L.mondayOf(L.today())}"><span class="avatar sm">${esc(initials(e.name))}</span><span class="qtext"><b>${esc(e.name)}</b></span></button>`).join('') || '<div class="empty-sm">Nobody has a timer running.</div>'}`;
}

function openQueue(anchor) {
  const { el, close } = popover(anchor, `<div class="pop-title">Waiting for your approval</div>${queueHtml()}`, { wide: true });
  el.onclick = ev => queueClick(ev, close);
}

async function queueClick(ev, close) {
  const act = ev.target.closest('[data-act]')?.dataset.act, rq = ev.target.closest('[data-r]')?.dataset.r;
  if (rq && act) {
    close();
    let comment = '';
    if (act === 'refuse') {
      comment = await promptModal('Refuse this vacation request?', 'Reason (optional, the employee sees it)', 'Refuse');
      if (comment === null) return;
    }
    const r = await call('db:reviewRequest', rq, act === 'grant' ? 'approved' : 'refused', comment);
    await reloadDb();
    return r.error ? toast(r.error, 'bad') : toast(act === 'grant' ? `Approved · ${fmtH(r.filled)} of vacation added to the timesheet` : 'Request refused', 'good');
  }
  const b = ev.target.closest('.qitem[data-w]');
  if (!b) return;
  empId = b.dataset.e;
  ws = b.dataset.w;
  close();
  render();
}

async function review(status) {
  const w = ws, id = empId, doc = weekDoc();
  let comment = '';
  if (status === 'rejected') {
    const what = doc.status === 'submitted' ? `the submitted days of week ${L.weekNumber(w)}` : `the approved days of week ${L.weekNumber(w)}`;
    comment = await promptModal(`Return ${what} to ${profile().name}?`, 'What should be fixed? (optional)', 'Return');
    if (comment === null) return;
  }
  const r = await call('db:review', id, w, status, comment);
  await reloadDb();
  if (r.error) return toast(r.error, 'bad');
  toast(status === 'approved' ? `Approved · exported to ${r.exported}` : 'Returned to employee', 'good');
}

// Employer Home page: what waits for review, the employees, the company rules. An employee's weeks are their own page.
function renderHome() {
  const c = db.settings;
  $('#homeReview').innerHTML = `<div class="card-head"><h2>To review</h2></div>${queueHtml()}`;
  $('#homePeople').innerHTML = `<div class="card-head"><h2>Employees</h2>${db.employees.length ? '<button class="btn sm" data-act="give">Give hours…</button>' : ''}<button class="btn sm primary" data-act="add">${ico('plus')} Add employee</button></div>
    <p class="hint">Each employee connects with their own code. Send it privately — anyone holding it can log hours as that person.</p>
    <div class="people">${db.employees.map(e => {
      const late = lateWeeks(e).length, b = empBalances(e), lim = L.limitLevel(L.debt(e, db.weeks[e.id] ?? {}, db.holidays), e, c);
      return `<div class="person" data-id="${esc(e.id)}">
        <span class="avatar">${esc(initials(e.name))}</span>
        <span class="pinfo"><b>${esc(e.name)}${lim ? ` <span class="kind k-${lim === 'hard' ? 'bad' : 'warn'}">${lim === 'hard' ? 'Hard debt limit' : 'Debt warning'}</span>` : ''} <span data-live="${esc(e.id)}"></span></b>
          <small>${terms(L.currentContract(e))} · since ${longDate(L.startOf(e))}${(next => (next ? ` · ${terms(next)} from ${longDate(next.from)}` : ''))(L.contracts(e).find(c => c.from > L.today()))}</small>
          <small>Left: ${fmtH(b.vacation)} vacation · ${fmtH(b.illness)} illness${b.free ? ` · ${fmtH(b.free)} free` : ''}</small>
          ${late ? `<button class="btn link late" data-act="late">${late} week${late > 1 ? 's' : ''} not submitted</button>` : ''}</span>
        <button class="btn sm" data-act="copy">${ico('copy')} Copy code</button>
        <button class="btn sm" data-act="edit">Edit</button>
        <button class="btn sm primary" data-act="open">Timesheets</button>
      </div>`;
    }).join('') || '<div class="empty-sm">No employees yet: add one, then send them their connection code.</div>'}
    </div>`;
  renderLive();
  if (!companyDirty) renderCompany($('#homeCompany'));
}

function peopleClick(e) {
  const act = e.target.closest('[data-act]')?.dataset.act;
  const emp = db.employees.find(x => x.id === e.target.closest('[data-id]')?.dataset.id);
  if (act === 'open') { empId = emp.id; render(); }
  if (act === 'copy') { call('copy', connCode(emp)); toast(`Connection code for ${emp.name} copied`, 'good'); }
  if (act === 'edit') editEmployee(emp);
  if (act === 'late') openLate(e.target.closest('[data-act]'), emp);
  if (act === 'add') editEmployee();
  if (act === 'give') openGiveHours();
}

function editEmployee(emp) {
  const cur = emp ? L.currentContract(emp) : null;
  const grants = emp ? db.grants.filter(g => g.employeeId === emp.id) : [], reqs = emp ? db.requests.filter(r => r.employeeId === emp.id) : [];
  const { el, close } = modal(`
    <h2>${emp ? 'Edit employee' : 'Add employee'}</h2>
    <form>
      <label class="field"><span>Full name</span><input id="fName" value="${esc(emp?.name)}" maxlength="100" required autofocus></label>
      <div class="row2">
        <label class="field"><span>Contract hours per week</span><input id="fHours" type="number" min="0.25" max="168" step="0.25" value="${cur?.hours ?? 40}" required></label>
        <label class="field"><span>Working days per week</span><input id="fDays" type="number" min="1" max="7" step="1" value="${cur?.workingDays ?? 5}" required></label>
      </div>
      <label class="field"><span>Employed since (first contract start)</span><input id="fStart" type="date" value="${emp ? L.startOf(emp) : L.today()}" required></label>
      <div class="row2">
        <label class="field"><span>Vacation hours per year</span><input id="fVac" type="number" min="0" max="2000" step="0.25" value="${cur?.vacationHours ?? 0}"></label>
        <label class="field"><span>Illness leave hours per year</span><input id="fIll" type="number" min="0" max="2000" step="0.25" value="${cur?.illnessHours ?? 0}"></label>
      </div>
      <label class="check"><input type="checkbox" id="fLimits"${emp?.debtLimits === false ? '' : ' checked'}> Apply the company's hours debt limits</label>
      <p class="hint">The weekly hours are spread evenly over the working days, from Monday (5 days = Monday to Friday). Days before the first contract start never count. Vacation and illness hours reset every year on that anniversary.
        ${emp ? `The fields above correct the ${L.contracts(emp).length > 1 ? 'contract in force today' : 'contract'} for its whole period; for a change from a given date, use <b>Change contract…</b> below.` : ''}</p>
      ${emp ? `<h3>Contracts</h3><div class="contracts">${contractRows(emp, true)}</div>
        <button type="button" class="btn sm" data-act="change">Change contract…</button>
        <h3>Hours given</h3><div class="grants">${grants.map(g => `<div class="req" data-g="${esc(g.id)}"><span class="req-range">${fmtH(g.minutes)} ${L.KIND_LABEL[g.bucket].toLowerCase()}<small>given ${longDate(g.date)}${g.expires ? ` · expires ${longDate(g.expires)}` : ''}${g.note ? ` · ${esc(g.note)}` : ''}</small></span><button type="button" class="btn link danger" data-act="delGrant">Remove</button></div>`).join('') || '<div class="empty-sm">None.</div>'}</div>
        <h3>Vacation requests</h3><div class="reqs">${requestRows(reqs, false)}</div>` : ''}
      ${emp ? '<div class="danger-zone"><button type="button" class="btn link" data-act="regen">New connection code…</button><button type="button" class="btn link danger" data-act="del">Delete employee…</button></div>' : ''}
      <div class="err"></div>
      <div class="modal-actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">${emp ? 'Save' : 'Add employee'}</button></div>
    </form>`, { wide: true });
  const v = id => el.querySelector(id).value;
  el.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const r = await call('db:saveEmployee', { id: emp?.id, name: v('#fName'), hours: Number(v('#fHours')), workingDays: Number(v('#fDays')), startDate: v('#fStart'),
      vacationHours: Number(v('#fVac')), illnessHours: Number(v('#fIll')), debtLimits: el.querySelector('#fLimits').checked });
    if (r.error) return (el.querySelector('.err').textContent = r.error);
    await reloadDb();
    close();
    if (!emp) { call('copy', connCode(r)); toast(`${r.name} added · connection code copied`, 'good'); }
  };
  el.onclick = async e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'change') changeContract(emp);
    if (act === 'delContract') {
      const from = e.target.closest('[data-from]').dataset.from;
      if (!await confirmModal('Remove this contract change?', `<p>The contract before it continues after ${longDate(from)}. Hours due and leave are recalculated.</p>`, 'Remove', 'danger')) return editEmployee(emp);
      const r = await call('db:deleteContract', emp.id, from);
      if (r.error) toast(r.error, 'bad');
      await reloadDb();
      return editEmployee(db.employees.find(x => x.id === emp.id));
    }
    if (act === 'delGrant') {
      await call('db:deleteGrant', e.target.closest('[data-g]').dataset.g);
      e.target.closest('[data-g]').remove();
      await reloadDb();
    }
    if (act === 'regen' && await confirmModal('Create a new connection code?', `<p>${esc(emp.name)}'s current code stops working immediately. You'll need to send them the new one.</p>`, 'Create new code')) {
      await call('db:regenerate', emp.id);
      await reloadDb();
      call('copy', connCode(db.employees.find(x => x.id === emp.id)));
      toast('New code copied — the old one no longer works', 'good');
    }
    if (act === 'del' && await confirmModal(`Delete ${esc(emp.name)}?`, '<p>This permanently removes the employee and <b>all their timesheets, leave and requests</b> from your database. Files already exported are kept.</p>', 'Delete', 'danger')) {
      await call('db:deleteEmployee', emp.id);
      await reloadDb();
      toast(`${emp.name} deleted`);
    }
  };
}

// New contract from a date: the current one ends the day before.
function changeContract(emp) {
  const cur = L.currentContract(emp), suggested = L.addDays(L.mondayOf(L.today()), 7);
  const { el } = modal(`
    <h2>Change ${esc(emp.name)}'s contract</h2>
    <p class="muted">The current contract ends the day before the new one starts. Every contract is kept: hours due, holidays and leave use the one in force on each day.</p>
    <form>
      <label class="field"><span>New contract starts on</span><input id="cFrom" type="date" min="${L.addDays(L.startOf(emp), 1)}" value="${suggested}" required></label>
      <div class="row2">
        <label class="field"><span>Contract hours per week</span><input id="cHours" type="number" min="0.25" max="168" step="0.25" value="${cur.hours}" required></label>
        <label class="field"><span>Working days per week</span><input id="cDays" type="number" min="1" max="7" step="1" value="${cur.workingDays}" required></label>
        <label class="field"><span>Vacation hours per year</span><input id="cVac" type="number" min="0" max="2000" step="0.25" value="${cur.vacationHours}"></label>
        <label class="field"><span>Illness leave hours per year</span><input id="cIll" type="number" min="0" max="2000" step="0.25" value="${cur.illnessHours}"></label>
      </div>
      <p class="hint">Yearly vacation and illness hours are prorated for the part of the contract year each contract covers. A date in the past recalculates those days too, approved ones included.</p>
      <div class="err"></div>
      <div class="modal-actions"><button type="button" class="btn" data-act="back">Cancel</button><button class="btn primary">Save change</button></div>
    </form>`);
  const v = id => el.querySelector(id).value;
  el.onclick = e => { if (e.target.closest('[data-act=back]')) editEmployee(emp); };
  el.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const r = await call('db:addContract', emp.id, { from: v('#cFrom'), hours: Number(v('#cHours')), workingDays: Number(v('#cDays')), vacationHours: Number(v('#cVac')), illnessHours: Number(v('#cIll')) });
    if (r.error) return (el.querySelector('.err').textContent = r.error);
    await reloadDb();
    toast(`New contract from ${longDate(v('#cFrom'))} saved`, 'good');
    editEmployee(db.employees.find(x => x.id === emp.id));
  };
}

function openGiveHours() {
  const { el, close } = modal(`
    <h2>Give hours</h2>
    <p class="muted">Adds hours to a leave bucket. Free hours are used like illness leave: the employee fills a day with them.</p>
    <form>
      <div class="checklist"><label class="check"><input type="checkbox" id="gAll"> <b>All employees</b></label>
        ${db.employees.map(e => `<label class="check"><input type="checkbox" name="emp" value="${esc(e.id)}"${e.id === empId ? ' checked' : ''}> ${esc(e.name)}</label>`).join('')}</div>
      <div class="row2">
        <label class="field"><span>Bucket</span><select id="gBucket"><option value="free">Free hours</option><option value="vacation">Vacation</option><option value="illness">Illness leave</option></select></label>
        <label class="field"><span>Hours</span><input id="gHours" type="number" min="0.25" max="2000" step="0.25" value="8" required></label>
        <label class="field"><span>Expires (optional)</span><input id="gExp" type="date" min="${L.today()}"></label>
        <label class="field"><span>Note (optional)</span><input id="gNote" maxlength="200" placeholder="e.g. Thanks for the launch weekend"></label>
      </div>
      <div class="err"></div>
      <div class="modal-actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Give hours</button></div>
    </form>`, { wide: true });
  const boxes = () => [...el.querySelectorAll('input[name=emp]')];
  el.querySelector('#gAll').onchange = e => boxes().forEach(b => { b.checked = e.target.checked; });
  el.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const r = await call('db:grant', { employeeIds: boxes().filter(b => b.checked).map(b => b.value), bucket: el.querySelector('#gBucket').value,
      hours: Number(el.querySelector('#gHours').value), expires: el.querySelector('#gExp').value || null, note: el.querySelector('#gNote').value });
    if (r.error) return (el.querySelector('.err').textContent = r.error);
    await reloadDb();
    toast(`Hours given to ${r.count} employee${r.count > 1 ? 's' : ''}`, 'good');
    close();
  };
}

function openEmployerSettings() {
  const s = db.settings, mode = s.adapter ?? (s.host ? 'custom' : '');
  const gone = mode && mode !== 'custom' && !db.adapters.some(a => a.name === mode); // saved adapter is unplugged
  const opt = (value, label) => `<option value="${esc(value)}"${value === mode ? ' selected' : ''}>${esc(label)}</option>`;
  const { el, close } = modal(`
    <h2>Settings</h2>
    <h3>Server</h3>
    <div class="status-line ${db.serverError ? 'bad' : 'good'}"><span class="dot"></span><span>${db.serverError ? esc(db.serverError) : `Running — employees connect to <code>https://${esc(db.address)}:${s.port}</code>`}</span></div>
    <div class="row2">
      <label class="field"><span>Employees reach this PC by</span><select id="sAdapter">
        ${opt('', `Computer name — ${db.hostname} (recommended)`)}
        ${db.adapters.map(a => opt(a.name, `${a.name} — ${a.addresses.join(', ')}`)).join('')}
        ${gone ? opt(mode, `${mode} — not connected`) : ''}
        ${opt('custom', 'Custom address…')}
      </select></label>
      <label class="field"><span>Port</span><input id="sPort" type="number" min="1024" max="65535" value="${s.port}"></label>
    </div>
    <label class="field" id="sHostRow"${mode === 'custom' ? '' : ' hidden'}><span>Custom address</span><input id="sHost" value="${esc(s.host)}" placeholder="e.g. office-pc.example.com or a VPN address"></label>
    <p class="hint">The computer name keeps working when this PC changes network (VPN on or off, another Wi-Fi). An adapter's address stops working when that address changes. For staff outside the office use a VPN (e.g. Tailscale) — don't open this port to the internet. Changing this or the port means sending new codes.</p>
    <h3>Approved timesheets</h3>
    <p class="hint">Each approved week is saved here as JSON and CSV, ready to import into payroll or your ERP.</p>
    <div class="pathrow"><input id="sExport" value="${esc(s.exportDir)}" readonly><button class="btn sm" data-act="browse">Browse…</button><button class="btn sm" data-act="open">Open</button></div>
    <h3>Database</h3>
    <div class="pathrow"><input value="${esc(db.dbFile)}" readonly><button class="btn sm" data-act="showDb">Show</button></div>
    <div class="update-row" style="margin-top:8px"><button class="btn sm" data-act="export">Export backup…</button><button class="btn sm" data-act="import">Import backup…</button>
      <span class="hint">Encrypted copy of everything, to restore it or move to another PC.</span></div>
    ${themePicker()}
    ${keysBlock()}
    ${updateBlock()}
    <div class="err"></div>
    <div class="modal-actions"><button class="btn link" data-act="role">Switch role…</button><span class="spacer"></span><button class="btn" data-close>Cancel</button><button class="btn primary" data-act="save">Save</button></div>`, { wide: true });
  el.querySelector('#sAdapter').onchange = e => { el.querySelector('#sHostRow').hidden = e.target.value !== 'custom'; };
  backupsRow(el);
  el.onclick = async e => {
    pickTheme(e);
    keysClick(e, el);
    updateClick(e, el);
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'browse') { const d = await call('pickDir'); if (d) el.querySelector('#sExport').value = d; }
    if (act === 'open') call('openPath', el.querySelector('#sExport').value);
    if (act === 'showDb') call('showFile', db.dbFile);
    if (act === 'role') switchRole();
    if (act === 'export') exportBackup();
    if (act === 'import') importBackup();
    if (act === 'save') {
      const r = await call('db:settings', { adapter: el.querySelector('#sAdapter').value, host: el.querySelector('#sHost').value, port: Number(el.querySelector('#sPort').value), exportDir: el.querySelector('#sExport').value });
      if (r.error) return (el.querySelector('.err').textContent = r.error);
      await reloadDb();
      close();
      toast('Settings saved', 'good');
    }
  };
}

// Home page card. Unsaved edits there are kept when the database changes (an employee submits): it is redrawn only when clean.
let companyDirty = false;
async function renderCompany(el) {
  const s = db.settings, h = structuredClone(s.holidays ?? { country: '', state: '', region: '', optional: [], given: [] });
  el.innerHTML = `
    <div class="card-head"><h2>Company rules</h2></div>
    <h3>Holidays</h3>
    <p class="hint">Holidays fill working days with the day's contract hours (employees can still add hours). Public holidays always count; tick the other ones your company gives.</p>
    <div class="row3">
      <label class="field"><span>Country</span><select id="cCountry"></select></label>
      <label class="field"><span>State / province</span><select id="cState"></select></label>
      <label class="field"><span>Region</span><select id="cRegion"></select></label>
    </div>
    <div class="checklist hol" id="cList"></div>
    <h3>Given days</h3>
    <p class="hint">One-time days off you give everyone, counted like holidays (shown as “Given day”).</p>
    <div id="cGiven"></div>
    <button type="button" class="btn sm" data-act="addGiven">${ico('plus')} Add a given day</button>
    <h3>Weekdays</h3>
    <p class="hint">Illness leave, free hours and vacation can only be taken on these days. Employees can still log hours on the others.</p>
    <div class="weekdays">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((n, i) => `<label class="check"><input type="checkbox" data-wd="${i}"${s.weekDays.includes(i) ? ' checked' : ''}><span>${n}</span></label>`).join('')}</div>
    <h3>Vacation</h3>
    <label class="field"><span>Notice needed for a vacation request (days)</span><input id="cNotice" type="number" min="0" max="365" value="${s.vacationNoticeDays ?? 14}"></label>
    <h3>Hours debt limits</h3>
    <div class="row2">
      <label class="field"><span>Warning at (hours, empty = off)</span><input id="cSoft" type="number" min="0.25" step="0.25" value="${s.debtSoft ?? ''}"></label>
      <label class="field"><span>Hard limit at (hours, empty = off)</span><input id="cHard" type="number" min="0.25" step="0.25" value="${s.debtHard ?? ''}"></label>
    </div>
    <p class="hint">Past a limit, you and the employee are both warned (a Windows notification for the hard limit). You can exempt an employee in their profile.</p>
    <div class="err"></div>
    <div class="modal-actions"><button class="btn primary" data-act="save">Save company rules</button></div>`;
  const sel = (id, map, value, none) => {
    el.querySelector(id).innerHTML = `<option value="">${none}</option>` + Object.entries(map).sort((a, b) => a[1].localeCompare(b[1]))
      .map(([k, v]) => `<option value="${esc(k)}"${k === value ? ' selected' : ''}>${esc(v)}</option>`).join('');
    el.querySelector(id).disabled = !Object.keys(map).length;
  };
  const load = async () => {
    const o = await call('holidays:options', h.country, h.state, h.region);
    sel('#cCountry', o.countries, h.country, 'No holidays');
    sel('#cState', o.states, h.state, 'Whole country');
    sel('#cRegion', o.regions, h.region, 'Whole state');
    el.querySelector('#cList').innerHTML = o.list.map(x => `<label class="check"><input type="checkbox" value="${esc(x.rule)}"${x.type === 'public' ? ' checked disabled' : h.optional.includes(x.rule) ? ' checked' : ''}>
      <span>${esc(x.name)} <small class="muted">${longDate(x.date)}${x.type === 'public' ? '' : ` · ${esc(x.type)}`}</small></span></label>`).join('') || (h.country ? '<div class="empty-sm">No holidays found.</div>' : '');
  };
  const givenRows = () => {
    el.querySelector('#cGiven').innerHTML = h.given.map((g, i) => `<div class="row2 given" data-i="${i}"><input type="date" value="${esc(g.date)}" data-f="date"><div class="pathrow"><input value="${esc(g.name)}" placeholder="Name, e.g. Company anniversary" data-f="name" maxlength="100"><button type="button" class="btn sm" data-act="delGiven">Remove</button></div></div>`).join('');
  };
  const optional = () => [...el.querySelectorAll('#cList input:not([disabled])')].filter(b => b.checked).map(b => b.value);
  el.onchange = async e => {
    companyDirty = true;
    const id = e.target.id;
    if (!['cCountry', 'cState', 'cRegion'].includes(id)) return;
    h.optional = optional();
    if (id === 'cCountry') Object.assign(h, { country: e.target.value, state: '', region: '' });
    if (id === 'cState') Object.assign(h, { state: e.target.value, region: '' });
    if (id === 'cRegion') h.region = e.target.value;
    await load();
  };
  el.oninput = e => {
    companyDirty = true;
    const row = e.target.closest('.given');
    if (row) h.given[row.dataset.i][e.target.dataset.f] = e.target.value;
  };
  el.onclick = async e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'addGiven') { companyDirty = true; h.given.push({ date: L.today(), name: '' }); givenRows(); }
    if (act === 'delGiven') { companyDirty = true; h.given.splice(Number(e.target.closest('.given').dataset.i), 1); givenRows(); }
    if (act === 'save') {
      h.optional = optional();
      const r = await call('db:company', { holidays: h, weekDays: [...el.querySelectorAll('[data-wd]')].filter(b => b.checked).map(b => Number(b.dataset.wd)), vacationNoticeDays: Number(el.querySelector('#cNotice').value), debtSoft: el.querySelector('#cSoft').value, debtHard: el.querySelector('#cHard').value });
      if (r.error) return (el.querySelector('.err').textContent = r.error);
      companyDirty = false;
      await reloadDb();
      toast('Company rules saved', 'good');
    }
  };
  givenRows();
  await load();
}

async function exportBackup() {
  const r = await call('db:export');
  if (!r) return;
  const { el } = modal(`
    <h2>Backup saved</h2>
    <p>${esc(r.file)}</p>
    <label class="field"><span>Key to open this backup</span><div class="pathrow"><input class="keybox" value="${esc(r.key)}" readonly><button class="btn sm" data-act="copyKey">${ico('copy')} Copy</button></div></label>
    <div class="banner bad">${ico('alert')}<div><b>Save this key now.</b> It is shown only once and is not stored anywhere: once you close this window it can't be shown again, and the backup can't be opened without it.</div></div>
    <div class="modal-actions"><button class="btn primary" data-close>I saved the key</button></div>`, { locked: true });
  el.onclick = e => { if (e.target.closest('[data-act=copyKey]')) { call('copy', r.key); toast('Key copied — paste it somewhere safe', 'good'); } };
}

async function importBackup() {
  const file = await call('db:pickBackup');
  if (!file) return;
  const key = await promptModal('Import a backup', 'Key shown when the backup was made', 'Continue', '', 100);
  if (!key) return;
  const check = await call('db:import', file, key, false); // opens it without applying: wrong key or file stops here
  if (check.error) return toast(check.error, 'bad', 8000);
  if (!await confirmModal('Replace this database?', `<p>Backup made ${when(check.created)} with Timesheet ${esc(check.app)}: ${check.employees} employee${check.employees === 1 ? '' : 's'}.</p>
    <p>Everything in this employer database is replaced by the backup: employees, timesheets, leave and settings. The current database file is kept next to it on disk, just in case.</p>`, 'Replace', 'danger')) return;
  const r = await call('db:import', file, key, true);
  if (r.error) return toast(r.error, 'bad', 8000);
  await reloadDb();
  toast(`Backup imported · ${r.employees} employee${r.employees === 1 ? '' : 's'}`, 'good');
}

/* ---------- role ---------- */

function chooseRole() {
  const { el, close } = modal(`
    <div class="welcome">
      <div class="logo lg">${ico('clock')}</div>
      <h2>Welcome to Timesheet</h2>
      <p class="muted">How will you use this app on this computer?</p>
      <div class="roles">
        <button class="role" data-role="employee">${ico('clock')}<b>I'm an employee</b><span>Log my hours, run the timer and send weekly timesheets to my employer.</span></button>
        <button class="role" data-role="employer">${ico('users')}<b>I'm the employer</b><span>Host the database, set contracts, review and approve timesheets.</span></button>
      </div>
      <div class="welcome-update">${updateBlock(false)}</div>
    </div>`, { locked: true, wide: true });
  el.onclick = async e => {
    const role = e.target.closest('[data-role]')?.dataset.role;
    if (!role) {
      await updateClick(e, el);
      if (!local.role && $('#modal').hidden) chooseRole(); // the update's confirmation replaced this screen and was cancelled
      return;
    }
    local.role = role;
    await saveLocal();
    close();
    start();
  };
}

async function switchRole() {
  if (!await confirmModal('Switch role?', '<p>Timesheet will restart and ask how you use it. Data on this computer is kept.</p>', 'Restart')) return;
  local.role = null;
  await saveLocal();
  call('relaunch');
}

/* ---------- UI primitives ---------- */

function modal(html, { locked = false, wide = false, onClose } = {}) {
  const m = $('#modal');
  m.innerHTML = `<div class="dialog${wide ? ' wide' : ''}" role="dialog" aria-modal="true" tabindex="-1">${html}</div>`;
  m.hidden = false;
  $('#pop').hidden = true;
  const close = () => { m.hidden = true; m.innerHTML = ''; onClose?.(); };
  m.onmousedown = e => { if (!locked && e.target === m) close(); };
  m.onclick = e => { if (e.target.closest('[data-close]')) close(); };
  m.onkeydown = e => { if (e.key === 'Escape' && !locked) close(); };
  (m.querySelector('[autofocus]') || m.firstElementChild).focus();
  return { el: m.firstElementChild, close };
}

function confirmModal(title, body, okLabel, kind = 'primary') {
  return new Promise(resolve => {
    const { el, close } = modal(`<h2>${title}</h2><div class="dialog-body">${body}</div>
      <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn ${kind}" data-ok autofocus>${okLabel}</button></div>`, { onClose: () => resolve(false) });
    el.querySelector('[data-ok]').onclick = () => { resolve(true); close(); };
  });
}

function promptModal(title, label, okLabel, value = '', max = 2000) {
  return new Promise(resolve => {
    const { el, close } = modal(`<h2>${esc(title)}</h2>
      <label class="field"><span>${esc(label)}</span><textarea maxlength="${max}" autofocus>${esc(value)}</textarea></label>
      <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>${esc(okLabel)}</button></div>`, { onClose: () => resolve(null) });
    el.querySelector('[data-ok]').onclick = () => { resolve(el.querySelector('textarea').value.trim()); close(); };
  });
}

// Anchored under an element, or at a point (context menus).
function popover(anchor, html, { wide = false } = {}) {
  const p = $('#pop');
  p.innerHTML = html;
  p.onclick = p.oncontextmenu = null; // the previous popover's
  p.className = `pop${wide ? ' wide' : ''}`;
  p.hidden = false;
  const r = anchor.getBoundingClientRect();
  p.style.top = `${Math.max(8, Math.min(r.bottom + 8, innerHeight - p.offsetHeight - 8))}px`;
  p.style.left = `${Math.max(8, Math.min(r.right - p.offsetWidth, innerWidth - p.offsetWidth - 8))}px`;
  const outside = e => { if (!p.contains(e.target) && !$('#menu').contains(e.target)) close(); }; // its right-click menu is not outside
  const close = () => { p.hidden = true; removeEventListener('mousedown', outside, true); };
  addEventListener('mousedown', outside, true);
  p.onkeydown = e => { if (e.key === 'Escape') close(); };
  return { el: p, close };
}

// Cut, Copy and Paste for the text field or the selected text under a right-click. Cut and Paste are Electron's own,
// on the focused field (focused again in case the click moved it).
function editItems(t) {
  const f = t.closest('textarea, input:not([type=checkbox]):not([type=radio]):not([type=date])');
  const text = f ? (f.selectionStart == null ? f.value : f.value.slice(f.selectionStart, f.selectionEnd)) : String(getSelection());
  if (!f && !text) return [];
  const editable = f && !f.readOnly && !f.disabled, run = act => () => { f.focus(); call('edit', act); };
  return [['Cut', editable && run('cut'), key('cut'), !editable || !text], ['Copy', () => call('copy', text), key('copy'), !text], ['Paste', editable && run('paste'), key('paste'), !editable]];
}

// items: [label, action, hint?, disabled?] or '-' for a separator.
// Its own layer, so a popover under it (the timer prompt) stays open. It never takes the focus: the field under the click
// keeps its caret and selection, and Cut / Paste act on it. Arrows and Enter pick from the keyboard; any other key closes it.
let closeMenu = null;
function contextMenu(x, y, items) {
  closeMenu?.();
  const m = $('#menu');
  m.innerHTML = `<div class="menu">${items.map((it, i) => (it === '-' ? '<hr>'
    : `<button class="mi" data-i="${i}" tabindex="-1"${it[3] ? ' disabled' : ''}><span>${esc(it[0])}</span>${it[2] ? `<small>${esc(it[2])}</small>` : ''}</button>`)).join('')}</div>`;
  m.hidden = false;
  m.style.top = `${Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 8))}px`;
  m.style.left = `${Math.max(8, Math.min(x, innerWidth - m.offsetWidth - 8))}px`;
  const all = [...m.querySelectorAll('.mi:not([disabled])')];
  let on = -1;
  const close = () => {
    m.hidden = true;
    closeMenu = null;
    removeEventListener('mousedown', outside, true);
    removeEventListener('keydown', keys, true);
    removeEventListener('blur', close);
  };
  const pick = b => { close(); items[b.dataset.i][1](); };
  const outside = e => { if (!m.contains(e.target)) close(); };
  const keys = e => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step || e.key === 'Escape' || (e.key === 'Enter' && on >= 0)) { e.preventDefault(); e.stopPropagation(); } // not for the dialog or the field
    if (step) {
      on = on < 0 ? (step > 0 ? 0 : all.length - 1) : (on + step + all.length) % all.length;
      all.forEach((b, i) => b.classList.toggle('on', i === on));
    } else if (e.key === 'Enter' && on >= 0) pick(all[on]);
    else close();
  };
  m.onmousedown = e => e.preventDefault(); // keeps the focus and the selection where they are
  m.onclick = e => { const b = e.target.closest('.mi'); if (b && !b.disabled) pick(b); };
  addEventListener('mousedown', outside, true);
  addEventListener('keydown', keys, true);
  addEventListener('blur', close);
  closeMenu = close;
}

function toast(msg, kind = '', ms = 3500) {
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = msg;
  $('#toasts').append(t);
  setTimeout(() => t.classList.add('out'), ms);
  setTimeout(() => t.remove(), ms + 400);
}
