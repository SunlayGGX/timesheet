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
};
const ico = name => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name]}</svg>`;

const fmtH = min => `${L.fmt(min)} h`;
const signed = min => (min > 0 ? '+' : '') + L.fmt(min);
const day = (d, opts) => L.fromISO(d).toLocaleDateString('en', opts);
const longDate = d => day(d, { month: 'short', day: 'numeric', year: 'numeric' });
const when = iso => (iso ? new Date(iso).toLocaleString('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const initials = name => name.split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase();
const STATUS = { draft: 'Draft', submitted: 'Submitted', approved: 'Approved', rejected: 'Returned' };
const DEL = `<button class="del" tabindex="-1" title="Delete line" aria-label="Delete line">${ico('x')}</button>`;
const GHOST = '<td><input class="cell hours" data-col="h" placeholder="0:00" aria-label="Hours"></td><td><input class="cell" data-col="n" placeholder="Add a line…" maxlength="2000" aria-label="Justification"></td><td></td>';

let local, db = null, empId = null, ws = L.mondayOf(L.today()), online = null, pushTimer, pushing = false;

const isEmployer = () => local.role === 'employer';
const profile = () => (isEmployer() ? db.employees.find(e => e.id === empId) : local.cache.employee);
const weeks = () => (isEmployer() ? db.weeks[empId] ?? {} : local.cache.weeks);
const weekDoc = (w = ws) => weeks()[w] ?? { status: 'draft', entries: [] };
const editable = () => !isEmployer() && ['draft', 'rejected'].includes(weekDoc().status);
const ensureWeek = (w = ws) => (local.cache.weeks[w] ??= { status: 'draft', entries: [] });
const saveLocal = () => call('local:save', local);
const goWeek = n => { ws = L.addDays(ws, n); render(); };

(async function boot() {
  for (const [id, name] of [['logo', 'clock'], ['prevBtn', 'left'], ['nextBtn', 'right'], ['settingsBtn', 'settings'], ['peopleBtn', 'users']]) $('#' + id).innerHTML = ico(name);
  bindChrome();
  bindGrid();
  local = await call('local:get');
  if (local.role) start(); else chooseRole();
})();

async function start() {
  if (isEmployer()) {
    db = await call('db:get');
    empId = db.employees[0]?.id ?? null;
    window.api.onDbChanged(reloadDb);
    render();
    if (!db.employees.length) openEmployees();
  } else {
    window.api.onRemote((kind, data) => (kind === 'snapshot' ? applySnapshot(data) : setOnline({ online: true, offline: false, denied: 'denied' }[data])));
    render();
    if (local.server) call('events:start'); else openConnect(true);
    setInterval(tick, 1000);
    tick();
  }
}

async function reloadDb() {
  db = await call('db:get');
  if (!db.employees.some(e => e.id === empId)) empId = db.employees[0]?.id ?? null;
  render();
}

/* ---------- rendering ---------- */

function render() {
  renderHeader();
  renderSummary();
  renderBanner();
  renderGrid();
}

function renderHeader() {
  const emp = isEmployer();
  $('#weekRange').textContent = L.weekLabel(ws);
  $('#weekNo').textContent = `Week ${L.weekNumber(ws)}`;
  $('#todayBtn').disabled = ws === L.mondayOf(L.today());
  $('#roleTag').hidden = !emp;
  $('#peopleBtn').hidden = $('#reviewBtn').hidden = !emp;
  $('#syncBtn').hidden = $('#timer').hidden = emp;
  renderDebt();
  if (emp) {
    $('#empPick').hidden = !db.employees.length;
    $('#empPick').innerHTML = db.employees.map(e => `<option value="${esc(e.id)}"${e.id === empId ? ' selected' : ''}>${esc(e.name)}</option>`).join('');
    const n = pendingReviews().length;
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
  const d = L.debt(p, weeks());
  el.className = `chip debt ${L.debtLevel(d, p)}`;
  el.innerHTML = `<span class="dot"></span><span class="lbl">Hours debt</span><b>${signed(d)} h</b>`;
  el.title = `${d > 0 ? 'Hours owed' : d < 0 ? 'Hours ahead of contract' : 'Even with contract'} since ${longDate(p.startWeek)}.\n` +
    'Each finished or submitted week adds its contract hours minus the hours worked.\n' +
    'Green: ahead · Orange: less than one week owed · Red: more than one week owed.';
}

function renderSummary() {
  const el = $('#summary'), p = profile();
  $('#gridwrap').hidden = !p;
  if (!p) {
    el.innerHTML = isEmployer()
      ? `<div class="empty">${ico('users')}<b>No employees yet</b><span>Add an employee, set their weekly contract hours, then send them their connection code.</span><button class="btn primary" data-act="addEmployee">${ico('plus')} Add employee</button></div>`
      : `<div class="empty">${ico('clock')}<b>Not connected</b><span>Connect to your employer to load your contract and start logging hours.</span><button class="btn primary" data-act="connect">Connect</button></div>`;
    return;
  }
  const doc = weekDoc(), total = L.worked(doc.entries), contract = L.contractMinutes(p, doc), left = contract - total;
  const pct = contract ? Math.min(100, (total / contract) * 100) : 0;
  // This week only: where she stands against the contract spread over her working days, up to the end of today.
  let pace = '';
  const open = ['draft', 'rejected'].includes(doc.status); // submitted/approved weeks are settled: no schedule, just short or over
  if (open && ws === L.mondayOf(L.today())) {
    const days = p.workingDays || 5, wd = L.weekDays(ws), due = L.dueSoFar(p, doc, ws), diff = total - due;
    const range = days > 1 ? `${day(wd[0], { weekday: 'short' })}–${day(wd[days - 1], { weekday: 'short' })}` : day(wd[0], { weekday: 'short' });
    pace = ` · <span class="tx-${diff < 0 ? 'warn' : 'good'}" title="Target by the end of today: ${fmtH(due)} (${fmtH(Math.round(contract / days))} per working day, ${range})">${
      diff < 0 ? `${fmtH(-diff)} behind schedule` : diff > 0 ? `${fmtH(diff)} ahead of schedule` : 'on schedule'}</span>`;
  }
  el.innerHTML = `
    <div class="sum-hours">
      <div class="sum-total"><b>${L.fmt(total)}</b><span>of ${fmtH(contract)}${isEmployer() ? ` · ${esc(p.name)}` : ''}</span></div>
      <div class="progress${left <= 0 ? ' done' : ''}"><i style="width:${pct}%"></i></div>
      <div class="sum-sub">${left > 0 ? `${fmtH(left)} ${!open || ws < L.mondayOf(L.today()) ? 'short' : 'left to complete the week'}` : left < 0 ? `${fmtH(-left)} over contract` : 'Contract hours complete'}${pace}</div>
    </div>
    <div class="sum-status"><span class="status s-${doc.status}">${STATUS[doc.status]}</span><span class="sum-meta">${statusMeta(doc)}</span></div>
    <div class="sum-actions">${summaryButtons(doc)}</div>`;
}

function statusMeta(doc) {
  const queued = !isEmployer() && local.dirty[ws];
  if (doc.status === 'submitted') return queued ? 'Will be sent when your employer is reachable' : `Sent ${when(doc.submittedAt)} · awaiting approval`;
  if (doc.status === 'approved') return `Approved ${when(doc.reviewedAt)}`;
  if (doc.status === 'rejected') return `Returned ${when(doc.reviewedAt)}`;
  if (isEmployer()) return 'Not submitted yet';
  return queued ? (online === true ? 'Saving…' : 'Saved on this computer') : 'All changes saved';
}

function summaryButtons(doc) {
  if (isEmployer()) {
    if (doc.status === 'submitted') return `<button class="btn" data-act="return">${ico('undo')} Return…</button><button class="btn good" data-act="approve">${ico('check')} Approve</button>`;
    return doc.status === 'approved' ? `<button class="btn" data-act="return">${ico('undo')} Return…</button>` : '';
  }
  if (doc.status === 'submitted') return `<button class="btn" data-act="recall">${ico('undo')} Recall</button>`;
  if (doc.status === 'approved') return `<span class="locked">${ico('lock')} Locked</span>`;
  return `<button class="btn primary" data-act="submit">${ico('send')} ${doc.status === 'rejected' ? 'Resubmit' : 'Submit timesheet'}</button>`;
}

function renderBanner() {
  const doc = weekDoc();
  $('#banner').innerHTML = profile() && doc.status === 'rejected'
    ? `<div class="banner">${ico('undo')}<div><b>${isEmployer() ? 'Returned to employee' : 'Returned by your employer'}</b>${doc.comment ? ` — “${esc(doc.comment)}”` : ''}${isEmployer() ? '' : '<div class="muted">Fix the lines below, then resubmit.</div>'}</div></div>`
    : '';
}

function renderGrid() {
  const grid = $('#grid'), doc = weekDoc(), edit = editable(), today = L.today();
  const a = document.activeElement;
  const focus = grid.contains(a) && a.dataset.col
    ? { id: a.closest('tr').dataset.id, date: a.closest('tbody').dataset.date, col: a.dataset.col, sel: [a.selectionStart, a.selectionEnd] }
    : null;
  let html = `<colgroup><col class="c-day"><col class="c-hours"><col><col class="c-x"></colgroup>
    <thead><tr><th>Day</th><th class="r">Hours</th><th>Justification</th><th></th></tr></thead>`;
  for (const d of L.weekDays(ws)) {
    const rows = doc.entries.filter(e => e.date === d && (e.minutes || e.note.trim() || e.id === focus?.id));
    const lines = rows.map(e => (edit ? editLine(e) : readLine(e)));
    if (edit) lines.push(GHOST);
    if (!lines.length) lines.push('<td class="ro r muted">—</td><td class="ro"></td><td></td>');
    const total = L.worked(rows), weekend = L.fromISO(d).getDay() % 6 === 0;
    const dayCell = `<td class="day-cell" rowspan="${lines.length}">
      <div class="dname">${day(d, { weekday: 'short' })}${d === today ? '<span class="today-pill">Today</span>' : ''}</div>
      <div class="ddate">${day(d, { month: 'short', day: 'numeric' })}</div>
      <div class="dtot${total > 1440 ? ' over' : ''}" data-d="${d}">${total ? fmtH(total) : ''}</div></td>`;
    const trAttr = i => (i < rows.length ? ` data-id="${esc(rows[i].id)}"` : edit ? ' class="ghost"' : '');
    html += `<tbody class="day${d === today ? ' today' : ''}${weekend ? ' weekend' : ''}" data-date="${d}">` +
      lines.map((l, i) => `<tr${trAttr(i)}>${i ? '' : dayCell}${l}</tr>`).join('') + '</tbody>';
  }
  grid.innerHTML = html;
  if (focus) {
    const row = focus.id ? `tr[data-id="${CSS.escape(focus.id)}"]` : `tbody[data-date="${focus.date}"] tr.ghost`;
    const el = grid.querySelector(`${row} [data-col="${focus.col}"]`);
    el?.focus();
    el?.setSelectionRange(...focus.sel);
  }
}
const editLine = e => `<td><input class="cell hours" data-col="h" value="${L.fmt(e.minutes)}" aria-label="Hours"></td><td><input class="cell" data-col="n" value="${esc(e.note)}" maxlength="2000" aria-label="Justification"></td><td>${DEL}</td>`;
const readLine = e => `<td class="ro r num">${L.fmt(e.minutes)}</td><td class="ro">${esc(e.note) || '<span class="muted">—</span>'}</td><td></td>`;

function renderDayTotals() {
  const entries = weekDoc().entries;
  for (const el of document.querySelectorAll('.dtot')) {
    const m = L.worked(entries.filter(e => e.date === el.dataset.d));
    el.textContent = m ? fmtH(m) : '';
    el.classList.toggle('over', m > 1440);
  }
}

/* ---------- spreadsheet editing ---------- */

function bindGrid() {
  const grid = $('#grid');
  grid.addEventListener('input', e => {
    const inp = e.target, tr = inp.closest('tr'), doc = ensureWeek();
    let entry = doc.entries.find(x => x.id === tr.dataset.id);
    if (!entry) { // typing in the blank line turns it into a real line and adds a new blank one below
      entry = { id: crypto.randomUUID(), date: tr.parentElement.dataset.date, minutes: 0, note: '' };
      doc.entries.push(entry);
      tr.dataset.id = entry.id;
      tr.classList.remove('ghost');
      tr.lastElementChild.innerHTML = DEL;
      const ghost = document.createElement('tr');
      ghost.className = 'ghost';
      ghost.innerHTML = GHOST;
      tr.after(ghost);
      tr.parentElement.querySelector('.day-cell').rowSpan++;
    }
    if (inp.dataset.col === 'n') entry.note = inp.value;
    else {
      const m = L.parseHours(inp.value);
      inp.classList.toggle('invalid', m === null);
      if (m !== null) entry.minutes = m;
    }
    markDirty(ws);
    renderSummary();
    renderDebt();
    renderDayTotals();
  });
  grid.addEventListener('focusin', e => {
    if (e.target.dataset?.col === 'h') e.target.dataset.was = L.parseHours(e.target.value) ?? 0;
  });
  grid.addEventListener('focusout', e => {
    const inp = e.target;
    if (inp.dataset?.col !== 'h') return;
    const entry = weekDoc().entries.find(x => x.id === inp.closest('tr').dataset.id);
    if (!entry) return;
    // Typing "25" passes through a valid "2": never keep a half-typed value, go back to what the cell held before.
    if (inp.classList.contains('invalid')) {
      toast(`“${inp.value.trim()}” isn't a valid number of hours. Use 0 to 24, like 7:30 or 7.5.`, 'bad');
      entry.minutes = Number(inp.dataset.was) || 0;
      markDirty(ws);
      renderSummary();
      renderDebt();
      renderDayTotals();
    }
    inp.value = L.fmt(entry.minutes);
    inp.classList.remove('invalid');
  });
  grid.addEventListener('keydown', e => {
    const inp = e.target, dir = { ArrowDown: 1, Enter: e.shiftKey ? -1 : 1, ArrowUp: -1 }[e.key];
    if (!dir || !inp.dataset?.col || e.altKey) return;
    e.preventDefault();
    const cells = [...grid.querySelectorAll(`[data-col="${inp.dataset.col}"]`)];
    const next = cells[cells.indexOf(inp) + dir];
    if (next) { next.focus(); next.select(); }
  });
  grid.addEventListener('click', e => {
    const tr = e.target.closest('.del')?.closest('tr');
    if (!tr) return;
    const doc = ensureWeek();
    doc.entries = doc.entries.filter(x => x.id !== tr.dataset.id);
    markDirty(ws);
    render();
  });
}

// Every change is written to this computer first, then queued for the employer.
function markDirty(w, now = false) {
  local.dirty[w] = (local.dirty[w] || 0) + 1;
  saveLocal();
  renderSync();
  clearTimeout(pushTimer);
  pushTimer = setTimeout(pushDirty, now ? 0 : 1200);
}

/* ---------- header controls ---------- */

function bindChrome() {
  $('#prevBtn').onclick = () => goWeek(-7);
  $('#nextBtn').onclick = () => goWeek(7);
  $('#todayBtn').onclick = () => { ws = L.mondayOf(L.today()); render(); };
  $('#weekLabel').onclick = () => { const p = $('#datePick'); p.value = ws; p.showPicker(); };
  $('#datePick').onchange = e => { if (e.target.value) { ws = L.mondayOf(e.target.value); render(); } };
  $('#empPick').onchange = e => { empId = e.target.value; render(); };
  $('#settingsBtn').onclick = () => (isEmployer() ? openEmployerSettings() : openEmployeeSettings());
  $('#peopleBtn').onclick = () => openEmployees();
  $('#reviewBtn').onclick = e => openQueue(e.currentTarget);
  $('#syncBtn').onclick = () => (!local.server || online === 'denied' ? openConnect(false) : call('events:start'));
  $('#summary').onclick = e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    ({
      submit: submitWeek, recall: recallWeek,
      approve: () => review('approved'), return: () => review('rejected'),
      addEmployee: () => editEmployee(), connect: () => openConnect(false),
    })[act]?.();
  };
  addEventListener('keydown', e => {
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && $('#modal').hidden) {
      e.preventDefault();
      goWeek(e.key === 'ArrowLeft' ? -7 : 7);
    }
  });
}

/* ---------- employee: sync with the employer ---------- */

const gridSig = () => JSON.stringify([ws, weekDoc().status, weekDoc().entries, weekDoc().comment]);

function afterRemote(before) {
  renderHeader();
  renderSummary();
  if (gridSig() !== before) { renderBanner(); renderGrid(); }
}

// The employer pushed fresh data (also the first message after connecting = the pull).
// It replaces the local copy, except weeks with local changes not sent yet: those are pushed next.
function applySnapshot(snap) {
  const before = gridSig();
  for (const [w, doc] of Object.entries(snap.weeks)) {
    if (local.dirty[w]) continue;
    const old = local.cache.weeks[w];
    if (old?.status === 'submitted' && (doc.status === 'approved' || doc.status === 'rejected')) notifyReview(w, doc);
    local.cache.weeks[w] = doc;
  }
  local.cache.employee = snap.employee;
  setOnline(true);
  saveLocal();
  afterRemote(before);
  pushDirty();
}

// Sends each week changed on this computer: its lines and whether it is submitted (submit:false on a submitted week = recall).
async function pushDirty() {
  if (pushing || !local.server || online === 'denied' || !Object.keys(local.dirty).length) return;
  pushing = true;
  const before = gridSig();
  let editedMeanwhile = false;
  try {
    for (const [w, rev] of Object.entries(local.dirty)) {
      const doc = local.cache.weeks[w];
      const r = await call('remote', 'PUT', `/api/weeks/${w}`, { entries: doc.entries, submit: doc.status === 'submitted' });
      if (r.offline) { setOnline(false); break; }
      if (r.status === 401) { setOnline('denied'); break; }
      if (r.status === 409) { // approved on the employer side before this change arrived: the employer's copy wins
        if (JSON.stringify(doc.entries) !== JSON.stringify(r.body.week.entries) || doc.status !== 'submitted') {
          toast(`Week ${L.weekNumber(w)} was approved before your changes reached your employer, so they were not applied.`, 'warn');
        }
        local.cache.weeks[w] = r.body.week;
        delete local.dirty[w];
        continue;
      }
      if (r.status !== 200) { toast(r.body?.error || `Server error ${r.status}`, 'bad'); break; }
      if (local.dirty[w] === rev) { Object.assign(doc, r.body, { entries: doc.entries }); delete local.dirty[w]; }
      else editedMeanwhile = true;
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
  new Notification(title, { body: ok ? `Your timesheet for ${L.weekLabel(w)} was approved.` : doc.comment || 'Your employer asked for changes.' });
  toast(title, ok ? 'good' : 'warn');
}

async function submitWeek() {
  const w = ws, p = profile(), doc = weekDoc(w);
  if (local.timer && L.mondayOf(local.timer.date) === w) return toast('Stop the timer before submitting this week.', 'warn');
  const total = L.worked(doc.entries), left = L.contractMinutes(p, doc) - total;
  const ok = await confirmModal(`Submit week ${L.weekNumber(w)}?`, `
    <p><b>${fmtH(total)}</b> logged for ${L.weekLabel(w)}.</p>
    <p>${left > 0 ? `<span class="tx-warn">${fmtH(left)} short</span> — added to your hours debt.` : left < 0 ? `<span class="tx-good">${fmtH(-left)} over contract</span> — taken off your hours debt.` : 'Exactly your contract hours.'}</p>
    <p class="muted">The week is locked until your employer reviews it. You can recall it before then.${online === true ? '' : ' You are offline: it will be sent as soon as your employer is reachable.'}</p>`, `${ico('send')} Submit`);
  if (!ok) return;
  Object.assign(ensureWeek(w), { status: 'submitted', submittedAt: new Date().toISOString(), contractMinutes: Math.round(p.contractHours * 60) });
  markDirty(w, true);
  render();
  toast(online === true ? 'Timesheet submitted' : 'Timesheet submitted on this computer — it will be sent once you are back online', 'good');
}

function recallWeek() {
  const doc = ensureWeek(ws);
  doc.status = 'draft';
  delete doc.submittedAt;
  delete doc.contractMinutes;
  markDirty(ws, true);
  render();
  toast('Week recalled — you can edit it again');
}

/* ---------- employee: timer ---------- */

function renderTimer() {
  const t = local.timer;
  $('#timer').innerHTML = t
    ? `<div class="timer running" title="${esc(t.note)}"><span class="rec"></span><span class="t-note">${esc(t.note)}</span><b class="t-time" id="tTime">${elapsed(t)}</b><button class="stop" id="stopBtn" title="Stop and add to ${day(t.date, { weekday: 'long' })}" aria-label="Stop timer">${ico('stop')}</button></div>`
    : `<button class="btn timer-start" id="startBtn"${profile() ? '' : ' disabled'}>${ico('play')}<span class="lbl">Start timer</span></button>`;
  $('#startBtn')?.addEventListener('click', e => openTimerPop(e.currentTarget));
  $('#stopBtn')?.addEventListener('click', stopTimer);
}

const pad2 = n => String(n).padStart(2, '0');
function elapsed(t) {
  const s = Math.max(0, Math.floor((Date.now() - t.start) / 1000));
  return `${Math.floor(s / 3600)}:${pad2(Math.floor(s / 60) % 60)}:${pad2(s % 60)}`;
}

function tick() {
  const t = local.timer, el = $('#tTime');
  if (t && el) el.textContent = elapsed(t);
  document.title = t ? `● ${elapsed(t).slice(0, -3)} · ${t.note} — Timesheet` : 'Timesheet';
}

function openTimerPop(anchor) {
  const today = L.today(), doc = local.cache.weeks[L.mondayOf(today)];
  if (doc && !['draft', 'rejected'].includes(doc.status)) return toast('This week is already submitted. Recall it to log more time.', 'warn');
  const { el, close } = popover(anchor, `
    <form class="timer-pop">
      <label for="tNote">What are you working on?</label>
      <input id="tNote" maxlength="2000" placeholder="e.g. Client call — Project Aurora" autocomplete="off">
      <div class="pop-actions"><span class="hint">Added to today's sheet when you stop.</span><button class="btn primary sm">${ico('play')} Start</button></div>
    </form>`);
  const input = el.querySelector('input');
  input.focus();
  el.querySelector('form').onsubmit = e => {
    e.preventDefault();
    if (!input.value.trim()) return input.focus();
    local.timer = { start: Date.now(), date: today, note: input.value.trim() };
    close();
    saveLocal();
    renderTimer();
    tick();
  };
}

function stopTimer() {
  const t = local.timer, minutes = Math.min(1440, Math.round((Date.now() - t.start) / 60000));
  local.timer = null;
  renderTimer();
  tick();
  if (minutes < 1) { saveLocal(); return toast('Less than a minute — nothing recorded.'); }
  // shortcut: a session crossing midnight is booked entirely on the day it started; split it if that matters.
  const w = L.mondayOf(t.date), entry = { id: crypto.randomUUID(), date: t.date, minutes, note: t.note };
  ensureWeek(w).entries.push(entry);
  markDirty(w);
  ws = w;
  render();
  document.querySelector(`tr[data-id="${entry.id}"]`)?.classList.add('flash');
  toast(`${fmtH(minutes)} added to ${day(t.date, { weekday: 'long' })}`, 'good');
}

/* ---------- employee: connection & settings ---------- */

function openConnect(first) {
  const { el, close } = modal(`
    <h2>Connect to your employer</h2>
    <p class="muted">Paste the connection code your employer sent you. It looks like <code>https://OFFICE-PC:4780#…</code></p>
    <form>
      <label class="field"><span>Connection code</span><input id="code" spellcheck="false" autocomplete="off" autofocus></label>
      <div class="err"></div>
      <div class="modal-actions">
        ${first ? '<button type="button" class="btn link" data-act="role">I\'m the employer</button><span class="spacer"></span>' : '<button type="button" class="btn" data-close>Cancel</button>'}
        <button class="btn primary" id="connBtn">Connect</button>
      </div>
    </form>`, { locked: first });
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

// Settings block shared by both roles: check GitHub for a newer release and offer its installer.
const updateBlock = () => `<h3>Updates</h3><div class="update-row"><button class="btn sm" data-act="update">Check for updates</button><span class="update-msg muted"></span></div>`;
async function updateClick(e, el) {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'getUpdate') return call('update:open');
  if (act !== 'update') return;
  const msg = el.querySelector('.update-msg');
  msg.textContent = 'Checking…';
  const r = await call('update:check');
  msg.innerHTML = r.error ? esc(r.error) : r.newer
    ? `Version ${esc(r.latest)} is available (you have ${esc(r.current)}). <button class="btn link" data-act="getUpdate">Download the installer</button>`
    : `You have the latest version (${esc(r.current)}).`;
}

function openEmployeeSettings() {
  const p = local.cache.employee;
  const st = !local.server ? ['off', 'Not connected'] : online === true ? ['good', `Connected to <code>${esc(local.server.url)}</code>`]
    : online === 'denied' ? ['bad', 'Connection code no longer valid'] : ['off', `Can't reach <code>${esc(local.server.url)}</code> right now`];
  const { el } = modal(`
    <h2>Settings</h2>
    <h3>Your contract</h3>
    <dl class="kv"><dt>Name</dt><dd>${esc(p?.name ?? '—')}</dd><dt>Weekly hours</dt><dd>${p ? `${p.contractHours} h over ${p.workingDays || 5} days` : '—'}</dd><dt>Hours debt counted from</dt><dd>${p ? longDate(p.startWeek) : '—'}</dd></dl>
    <p class="hint">Set by your employer.</p>
    <h3>Connection</h3>
    <div class="status-line ${st[0]}"><span class="dot"></span><span>${st[1]}</span></div>
    <p class="hint">Everything you do is saved on this computer first and sent to your employer when connected.</p>
    ${themePicker()}
    ${updateBlock()}
    <div class="modal-actions"><button class="btn link" data-act="role">Switch role…</button><span class="spacer"></span><button class="btn" data-act="code">Change connection code</button><button class="btn primary" data-close autofocus>Done</button></div>`);
  el.onclick = e => {
    pickTheme(e);
    updateClick(e, el);
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'code') openConnect(false);
    if (act === 'role') switchRole();
  };
}

/* ---------- employer ---------- */

const pendingReviews = () => db.employees
  .flatMap(e => Object.entries(db.weeks[e.id] ?? {}).filter(([, d]) => d.status === 'submitted').map(([w]) => ({ e, w })))
  .sort((a, b) => a.w.localeCompare(b.w));
const connCode = e => `https://${db.address}:${db.settings.port}#${e.token}.${db.fingerprint}`;

function openQueue(anchor) {
  const items = pendingReviews();
  const { el, close } = popover(anchor, `<div class="pop-title">Waiting for your approval</div>` + (items.map(({ e, w }) => `
    <button class="qitem" data-e="${esc(e.id)}" data-w="${w}">
      <span class="avatar sm">${esc(initials(e.name))}</span>
      <span class="qtext"><b>${esc(e.name)}</b><small>Week ${L.weekNumber(w)} · ${L.weekLabel(w)}</small></span>
      <span class="qh">${fmtH(L.worked(db.weeks[e.id][w].entries))}</span>
    </button>`).join('') || `<div class="empty-sm">${ico('check')} All caught up.</div>`));
  el.onclick = ev => {
    const b = ev.target.closest('.qitem');
    if (!b) return;
    empId = b.dataset.e;
    ws = b.dataset.w;
    close();
    render();
  };
}

async function review(status) {
  const w = ws, id = empId;
  let comment = '';
  if (status === 'rejected') {
    comment = await promptModal(`Return week ${L.weekNumber(w)} to ${profile().name}?`, 'What should be fixed? (optional)', 'Return week');
    if (comment === null) return;
  }
  const r = await call('db:review', id, w, status, comment);
  await reloadDb();
  if (r.error) return toast(r.error, 'bad');
  toast(status === 'approved' ? `Approved · exported to ${r.exported}` : 'Returned to employee', 'good');
}

function openEmployees() {
  const { el } = modal(`
    <h2>Employees</h2>
    <p class="muted">Each employee connects with their own code. Send it privately — anyone holding it can log hours as that person.</p>
    <div class="people">${db.employees.map(e => `
      <div class="person" data-id="${esc(e.id)}">
        <span class="avatar">${esc(initials(e.name))}</span>
        <span class="pinfo"><b>${esc(e.name)}</b><small>${e.contractHours} h / week over ${e.workingDays || 5} days · hours debt from ${longDate(e.startWeek)}</small></span>
        <button class="btn sm" data-act="copy">${ico('copy')} Copy code</button>
        <button class="btn sm" data-act="edit">Edit</button>
      </div>`).join('') || '<div class="empty-sm">No employees yet.</div>'}
    </div>
    <div class="modal-actions"><button class="btn" data-close>Close</button><button class="btn primary" data-act="add" autofocus>${ico('plus')} Add employee</button></div>`, { wide: true });
  el.onclick = e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    const emp = db.employees.find(x => x.id === e.target.closest('[data-id]')?.dataset.id);
    if (act === 'copy') { call('copy', connCode(emp)); toast(`Connection code for ${emp.name} copied`, 'good'); }
    if (act === 'edit') editEmployee(emp);
    if (act === 'add') editEmployee();
  };
}

function editEmployee(emp) {
  const { el } = modal(`
    <h2>${emp ? 'Edit employee' : 'Add employee'}</h2>
    <form>
      <label class="field"><span>Full name</span><input id="fName" value="${esc(emp?.name)}" maxlength="100" required autofocus></label>
      <div class="row2">
        <label class="field"><span>Contract hours per week</span><input id="fHours" type="number" min="0.25" max="168" step="0.25" value="${emp?.contractHours ?? 40}" required></label>
        <label class="field"><span>Working days per week</span><input id="fDays" type="number" min="1" max="7" step="1" value="${emp?.workingDays ?? 5}" required></label>
      </div>
      <label class="field"><span>Count hours debt from</span><input id="fStart" type="date" value="${emp?.startWeek ?? L.mondayOf(L.today())}" required></label>
      <p class="hint">The weekly hours are spread evenly over the working days, from Monday (5 days = Monday to Friday); the employee sees whether they are ahead or behind that schedule during the week. Hours debt starts on the Monday of the chosen week. Changing the contract doesn't alter weeks already submitted.</p>
      ${emp ? '<div class="danger-zone"><button type="button" class="btn link" data-act="regen">New connection code…</button><button type="button" class="btn link danger" data-act="del">Delete employee…</button></div>' : ''}
      <div class="err"></div>
      <div class="modal-actions"><button type="button" class="btn" data-act="back">Cancel</button><button class="btn primary">${emp ? 'Save' : 'Add employee'}</button></div>
    </form>`);
  el.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const r = await call('db:saveEmployee', { id: emp?.id, name: el.querySelector('#fName').value, contractHours: Number(el.querySelector('#fHours').value), workingDays: Number(el.querySelector('#fDays').value), startWeek: el.querySelector('#fStart').value });
    if (r.error) return (el.querySelector('.err').textContent = r.error);
    await reloadDb();
    empId = r.id;
    render();
    if (!emp) { call('copy', connCode(r)); toast(`${r.name} added · connection code copied`, 'good'); }
    openEmployees();
  };
  el.onclick = async e => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'back') openEmployees();
    if (act === 'regen' && await confirmModal('Create a new connection code?', `<p>${esc(emp.name)}'s current code stops working immediately. You'll need to send them the new one.</p>`, 'Create new code')) {
      await call('db:regenerate', emp.id);
      await reloadDb();
      call('copy', connCode(db.employees.find(x => x.id === emp.id)));
      toast('New code copied — the old one no longer works', 'good');
      openEmployees();
    }
    if (act === 'del' && await confirmModal(`Delete ${esc(emp.name)}?`, '<p>This permanently removes the employee and <b>all their timesheets</b> from your database. Files already exported are kept.</p>', 'Delete', 'danger')) {
      await call('db:deleteEmployee', emp.id);
      await reloadDb();
      toast(`${emp.name} deleted`);
      openEmployees();
    }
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
    ${themePicker()}
    ${updateBlock()}
    <div class="err"></div>
    <div class="modal-actions"><button class="btn link" data-act="role">Switch role…</button><span class="spacer"></span><button class="btn" data-close>Cancel</button><button class="btn primary" data-act="save">Save</button></div>`, { wide: true });
  el.querySelector('#sAdapter').onchange = e => { el.querySelector('#sHostRow').hidden = e.target.value !== 'custom'; };
  el.onclick = async e => {
    pickTheme(e);
    updateClick(e, el);
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'browse') { const d = await call('pickDir'); if (d) el.querySelector('#sExport').value = d; }
    if (act === 'open') call('openPath', el.querySelector('#sExport').value);
    if (act === 'showDb') call('showFile', db.dbFile);
    if (act === 'role') switchRole();
    if (act === 'save') {
      const r = await call('db:settings', { adapter: el.querySelector('#sAdapter').value, host: el.querySelector('#sHost').value, port: Number(el.querySelector('#sPort').value), exportDir: el.querySelector('#sExport').value });
      if (r.error) return (el.querySelector('.err').textContent = r.error);
      await reloadDb();
      close();
      toast('Settings saved', 'good');
    }
  };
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
    </div>`, { locked: true, wide: true });
  el.onclick = async e => {
    const role = e.target.closest('[data-role]')?.dataset.role;
    if (!role) return;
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

function promptModal(title, label, okLabel) {
  return new Promise(resolve => {
    const { el, close } = modal(`<h2>${esc(title)}</h2>
      <label class="field"><span>${esc(label)}</span><textarea maxlength="2000" autofocus></textarea></label>
      <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>${esc(okLabel)}</button></div>`, { onClose: () => resolve(null) });
    el.querySelector('[data-ok]').onclick = () => { resolve(el.querySelector('textarea').value.trim()); close(); };
  });
}

function popover(anchor, html) {
  const p = $('#pop');
  p.innerHTML = html;
  p.hidden = false;
  const r = anchor.getBoundingClientRect();
  p.style.top = `${r.bottom + 8}px`;
  p.style.left = `${Math.max(8, Math.min(r.right - p.offsetWidth, innerWidth - p.offsetWidth - 8))}px`;
  const outside = e => { if (!p.contains(e.target)) close(); };
  const close = () => { p.hidden = true; removeEventListener('mousedown', outside, true); };
  addEventListener('mousedown', outside, true);
  p.onkeydown = e => { if (e.key === 'Escape') close(); };
  return { el: p, close };
}

function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = msg;
  $('#toasts').append(t);
  setTimeout(() => t.classList.add('out'), 3500);
  setTimeout(() => t.remove(), 3900);
}
