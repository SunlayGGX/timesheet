const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, nativeTheme, powerMonitor, Tray, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const L = require('./src/logic');
const Holidays = require('date-holidays');
const { createServer, review, reviewRequest, adapters, publicAddress, makeCertificate, certFingerprint, employerRequest, unreachable } = require('./server');
const { exportBackup, readBackup, moveData } = require('./backup');
const U = require('./update');
const { spawn } = require('node:child_process');
// A computer name often resolves to an IPv6 link-local address first, which Node can't use (it drops the zone): try IPv4 first.
require('node:dns').setDefaultResultOrder('ipv4first');

if (process.env.TIMESHEET_DATA_DIR) app.setPath('userData', path.resolve(process.env.TIMESHEET_DATA_DIR));
app.setAppUserModelId('app.timesheet.desktop');

let win, local, db, server, serverError = null;
let tray, quitting = false, asking = false;
// Employer database folder (database.json, certificate.json): DataDir in setup.ini, picked in the installer, or the app's data folder.
let dataDir;

// JSON file with atomic writes; an unreadable file is moved aside, never overwritten.
function store(name, fallback, dir = app.getPath('userData')) {
  const file = path.join(dir, name);
  let data = fallback;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') fs.renameSync(file, `${file}.unreadable-${Date.now()}`); }
  return {
    file, data,
    save() {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(this.data));
      fs.renameSync(`${file}.tmp`, file);
    },
  };
}

const send = (channel, data) => win?.webContents.send(channel, data);
const notify = () => send('db-changed');
const pushToEmployees = () => server?.broadcast();
const colors = () => (nativeTheme.shouldUseDarkColors
  ? { bg: '#0f1115', bar: '#171a21', symbols: '#c3c8d2' }
  : { bg: '#f3f4f7', bar: '#ffffff', symbols: '#5b6472' });
const newToken = () => crypto.randomBytes(24).toString('base64url');

// The employer's HTTPS identity, made once. Connection codes carry its fingerprint, so replacing it means new codes.
let identity;
function serverCert() {
  if (!identity) {
    const s = store('certificate.json', null, dataDir);
    if (!s.data) { s.data = makeCertificate(); s.save(); }
    identity = { ...s.data, fingerprint: certFingerprint(s.data.cert) };
  }
  return identity;
}

// Company calendar, date -> { name, kind }: the country's public holidays, the optional ones the employer ticked, and
// the employer's given days. Covers the earliest contract start to next year, so past weeks never change.
let holidayCache = {};
function holidays() {
  const h = db.data.settings.holidays ?? {}, year = new Date().getFullYear();
  const first = Math.min(year - 1, ...db.data.employees.map(e => Number(L.startOf(e).slice(0, 4))));
  const key = JSON.stringify([h, first, year]);
  if (holidayCache.key !== key) {
    const map = {};
    if (h.country) {
      const hd = new Holidays(h.country, h.state || undefined, h.region || undefined);
      for (let y = first; y <= year + 1; y++) {
        for (const x of hd.getHolidays(y, 'en')) {
          if (x.type === 'public' || (h.optional ?? []).includes(x.rule)) map[x.date.slice(0, 10)] ??= { name: x.name, kind: 'holiday' };
        }
      }
    }
    for (const g of h.given ?? []) map[g.date] = { name: g.name, kind: 'given' };
    holidayCache = { key, map };
  }
  return holidayCache.map;
}

// Databases from 0.0.x: whole-week statuses, contract start on a Monday, no leave or company settings.
function migrate(data) {
  data.grants ??= [];
  data.requests ??= [];
  data.settings.holidays ??= { country: '', state: '', region: '', optional: [], given: [] };
  data.settings.vacationNoticeDays ??= 14;
  data.settings.weekDays ??= [0, 1, 2, 3, 4];
  data.settings.debtSoft ??= null;
  data.settings.debtHard ??= null;
  for (const e of data.employees) { // one contract in flat fields before 0.2.0: it becomes the first of a list
    e.contracts = L.contracts(e).map(c => ({ ...c }));
    e.startDate = e.contracts[0].from;
    for (const k of ['startWeek', 'contractHours', 'workingDays', 'vacationHours', 'illnessHours']) delete e[k];
  }
  for (const weeks of Object.values(data.weeks)) for (const [ws, doc] of Object.entries(weeks)) L.normalizeWeek(doc, ws);
  return data;
}

function startServer() {
  if (!fs.existsSync(db.file)) db.save();
  server?.close();
  server?.closeAllConnections();
  serverError = null;
  server = createServer(db, serverCert(), { onChange: notify, onLive: () => send('live', server.live()), holidays });
  server.on('error', e => {
    serverError = e.code === 'EADDRINUSE' ? `Port ${db.data.settings.port} is already used by another program.` : e.message;
    notify();
  });
  server.listen(db.data.settings.port);
}

function exportWeek(emp, ws, doc) {
  const dir = db.data.settings.exportDir;
  fs.mkdirSync(dir, { recursive: true });
  const base = path.join(dir, `${L.slug(emp.name)}_${L.isoWeek(ws)}`);
  fs.writeFileSync(`${base}.json`, JSON.stringify(L.exportJSON(emp, ws, doc, holidays()), null, 2));
  fs.writeFileSync(`${base}.csv`, L.toCSV(emp, ws, doc, holidays()));
  return dir;
}

// Employee: one long-lived connection to the employer. The first message is the full pull,
// then the employer pushes fresh data whenever something changes. Reconnects on its own.
let events = null;
// The employer sees whether the timer runs, only while connected: sent when connecting, then at each change. Nothing else about it.
let reported = null, reporting = false; // reported: the state the employer has (null: not connected)
const timerState = () => (!local.data.timer ? 'off' : local.data.timer.pausedAt ? 'paused' : 'running');
async function reportTimer() {
  if (reporting) return; // the loop below picks the newest state up
  reporting = true;
  try {
    while (reported !== null && reported !== timerState()) {
      const timer = timerState();
      (await employerRequest(local.data.server, 'PUT', '/api/timer', { body: { timer }, signal: AbortSignal.timeout(8000) })).resume();
      reported = timer;
    }
  } catch { /* sent at the next change, or when reconnecting */ }
  reporting = false;
}
function connectEvents() {
  events?.abort();
  const creds = local.data.server;
  if (!creds) return;
  if (!creds.fingerprint) return send('remote-status', 'denied'); // code from 0.0.3 or older (plain HTTP): needs a new one
  const ctl = (events = new AbortController());
  let watchdog;
  const alive = () => { clearTimeout(watchdog); watchdog = setTimeout(() => ctl.abort(), 60000); }; // server pings every 25 s
  (async () => {
    try {
      alive();
      const timer = timerState(), res = await employerRequest(creds, 'GET', `/api/events?timer=${timer}`, { signal: ctl.signal });
      if (res.statusCode === 401) { clearTimeout(watchdog); res.destroy(); return send('remote-status', 'denied'); }
      if (res.statusCode !== 200) throw new Error(`HTTP ${res.statusCode}`);
      send('remote-status', 'online');
      reported = timer;
      reportTimer(); // it may have changed while connecting
      res.setEncoding('utf8');
      let buffer = '';
      for await (const chunk of res) {
        alive();
        buffer += chunk;
        for (let i; (i = buffer.indexOf('\n\n')) >= 0; buffer = buffer.slice(i + 2)) {
          const message = buffer.slice(0, i).split('\n'), data = message.filter(l => l.startsWith('data: ')).map(l => l.slice(6)).join('\n');
          if (data) send('remote-snapshot', JSON.parse(data));
          for (const l of message) if (l.startsWith('ask: ') && L.isWeekStart(l.slice(5))) send('ask-submit', l.slice(5));
        }
      }
    } catch { /* offline, aborted or dropped: handled below */ }
    clearTimeout(watchdog);
    if (events !== ctl) return; // replaced by a newer connection
    reported = null;
    send('remote-status', 'offline');
    setTimeout(() => { if (events === ctl) connectEvents(); }, 5000);
  })();
}

function createWindow() {
  const c = colors();
  win = new BrowserWindow({
    width: 1200, height: 800, minWidth: 880, minHeight: 560, show: false, backgroundColor: c.bg,
    titleBarStyle: 'hidden', titleBarOverlay: { color: c.bar, symbolColor: c.symbols, height: 52 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.once('ready-to-show', () => {
    try { fs.mkdirSync(BACKUP_DIR, { recursive: true }); fs.writeFileSync(MARKER, app.getVersion()); } catch { /* only the update watch reads it */ }
    if (process.argv.includes('--background')) toBackground(); // updated while in the background: stays there
    else win.show();
  });
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.on('close', e => {
    if (quitting) return;
    e.preventDefault();
    if (!asking) askClose();
  });
  // Only the user's close asks. A bare WM_CLOSE (the installer closing the app for an update: see installer/Timesheet.wxs) or
  // Windows shutting down closes it at once; a running timer is kept in local.json and goes on after the restart.
  // The X button closes the window without any message; Alt+F4 and the taskbar's Close send SC_CLOSE, then WM_CLOSE.
  let sysClose = false;
  win.hookWindowMessage(0x0112, w => { if ((w.readUInt32LE(0) & 0xfff0) === 0xf060) sysClose = true; }); // WM_SYSCOMMAND SC_CLOSE
  win.hookWindowMessage(0x0010, () => { if (!sysClose) quitting = true; sysClose = false; }); // WM_CLOSE
  win.on('query-session-end', () => { quitting = true; });
}

async function askClose() {
  asking = true;
  const timer = local.data.role === 'employee' && local.data.timer;
  const { response } = await dialog.showMessageBox(win, {
    type: 'question', title: 'Timesheet', noLink: true, defaultId: 0, cancelId: 2,
    buttons: ['Keep running in the background', 'Quit', 'Cancel'],
    message: 'Quit Timesheet or keep it running in the background?',
    detail: `In the background it waits in the notification area, by the clock: click its icon to come back.${timer ? '\nQuitting stops the timer and records its time.' : ''}`,
  }).finally(() => { asking = false; });
  if (response === 0) toBackground();
  if (response === 1) quit();
}

function toBackground() {
  win.hide();
  if (!tray) {
    tray = new Tray(app.isPackaged ? path.join(process.resourcesPath, 'icon.ico') : path.join(__dirname, 'build', 'icon.ico'));
    tray.setToolTip('Timesheet');
    tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open Timesheet', click: showWindow }, { label: 'Quit', click: quit }]));
    tray.on('click', showWindow);
  }
}

function showWindow() {
  if (!win) return;
  win.show();
  if (win.isMinimized()) win.restore();
  win.focus();
}

// The page stops the timer, saves and sends what it can to the employer, then answers 'quit'; it gets 10 s for that.
function quit() {
  win.hide();
  send('quit');
  setTimeout(() => { quitting = true; app.quit(); }, 10000);
}

const handle = (channel, fn) => ipcMain.handle(channel, (_e, ...args) => fn(...args));

// Both roles
handle('local:get', () => local.data);
handle('local:save', data => {
  local.data = data;
  local.save();
  nativeTheme.themeSource = data.theme || 'system';
  if (data.role === 'employer' && !server) startServer();
  if (data.role === 'employee') reportTimer();
});
handle('events:start', connectEvents);
handle('show', showWindow);
// The employer asks for a week: a Windows dialog over the other programs (owned by an invisible topmost window), also when
// Timesheet is in the background. 0: Submit, 1: Check first, 2: Not Yet. Enter is "Check first": the dialog can come up while typing.
handle('askSubmit', async (message, detail) => {
  const top = new BrowserWindow({ show: false, alwaysOnTop: true, width: 400, height: 200 });
  try {
    return (await dialog.showMessageBox(top, { type: 'question', title: 'Timesheet', noLink: true, defaultId: 1, cancelId: 2, buttons: ['Submit', 'Check first', 'Not Yet'], message, detail })).response;
  } finally { top.destroy(); }
});
handle('pickDir', async () => (await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] })).filePaths[0]);
handle('openPath', p => { fs.mkdirSync(p, { recursive: true }); return shell.openPath(p); });
handle('showFile', p => shell.showItemInFolder(p));
handle('copy', text => clipboard.writeText(text));
handle('edit', act => { if (['cut', 'copy', 'paste'].includes(act)) win.webContents[act](); }); // right-click menu and rebound keys, on the focused field
handle('relaunch', () => { app.relaunch(); app.exit(0); });
handle('quit', () => {
  if (ready && autoOn()) installUpdate(ready, { relaunch: false }); // a downloaded update installs as the app closes
  quitting = true;
  app.quit();
});

// Updates: the latest GitHub release and its latest.json (update.js). Releases without latest.json (before 0.2.1) can
// only be downloaded from their page. TIMESHEET_UPDATE_DIR: a folder with latest.json and the MSI, for testing.
const UPDATE_DIR = path.join(app.getPath('temp'), 'Timesheet-update');
const OWN_SETTINGS = U.settingsVersion(require('./package.json').installerSettings);
// Install scope written by the installer next to the exe (Scope=perUser|perMachine; none before 0.2.2 = per-machine).
const setupIni = () => { try { return fs.readFileSync(path.join(path.dirname(process.execPath), 'setup.ini'), 'utf8'); } catch { return ''; } };
const scopeIni = /^Scope=(perUser|perMachine)\s*$/mi.exec(setupIni())?.[1];
// No Scope line (setup.ini lost): a copy under the user's own folder can only be a per-user install.
const PER_USER = scopeIni ? scopeIni === 'perUser'
  : path.resolve(process.execPath).toLowerCase().startsWith(path.resolve(os.homedir()).toLowerCase() + path.sep);
let update = null; // { latest, mode, msiUrl | msiFile, sha256, page }
async function checkUpdate() {
  try {
    let info, msiUrl, msiFile, page = null;
    if (process.env.TIMESHEET_UPDATE_DIR) {
      info = JSON.parse(fs.readFileSync(path.join(process.env.TIMESHEET_UPDATE_DIR, 'latest.json'), 'utf8'));
      msiFile = path.join(process.env.TIMESHEET_UPDATE_DIR, info.msi);
    } else {
      const r = await fetch('https://api.github.com/repos/SunlayGGX/timesheet/releases/latest',
        { headers: { accept: 'application/vnd.github+json', 'user-agent': 'Timesheet' }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) return { error: `Could not check for updates (GitHub answered ${r.status}).` };
      const rel = await r.json(), asset = name => rel.assets?.find(a => a.name === name)?.browser_download_url;
      page = rel.assets?.find(a => a.name.endsWith('.msi'))?.browser_download_url ?? rel.html_url;
      const meta = asset('latest.json');
      info = meta ? await (await fetch(meta, { signal: AbortSignal.timeout(8000) })).json() : { version: String(rel.tag_name ?? '').replace(/^v/, '') };
      msiUrl = info.msi && asset(info.msi);
    }
    const current = app.getVersion(), newer = L.isNewer(info.version, current);
    const options = U.newOptions(OWN_SETTINGS, info.installerSettings ?? [], local.data.role);
    const mode = !(msiUrl || msiFile) || !/^[0-9a-f]{64}$/.test(info.sha256 ?? '') ? 'download' : options.length ? 'wizard' : 'silent';
    update = newer ? { latest: info.version, mode, msiUrl, msiFile, sha256: info.sha256, page } : null;
    return { current, latest: info.version, newer, mode, options, perUser: PER_USER };
  } catch {
    return { error: 'Could not reach GitHub. Check the internet connection and try again.' };
  }
}
handle('update:check', checkUpdate);
handle('update:open', () => update?.page?.startsWith('https://github.com/') && shell.openExternal(update.page));

// Copies a release file to `file`, checked against its SHA-256 from latest.json. from: a GitHub address, or a local file
// (TIMESHEET_UPDATE_DIR). Written next to it first, so `file` only ever exists whole and checked.
async function fetchChecked(file, from, sha256, progress = () => {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const part = `${file}.part`, hash = crypto.createHash('sha256'), out = fs.createWriteStream(part);
  const write = async chunk => { hash.update(chunk); if (!out.write(chunk)) await new Promise(r => out.once('drain', r)); };
  try {
    if (!from.startsWith('https://')) for await (const chunk of fs.createReadStream(from)) await write(chunk);
    else {
      if (!from.startsWith('https://github.com/')) throw new Error('Unexpected download address');
      const res = await fetch(from, { signal: AbortSignal.timeout(15 * 60000) });
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      const size = Number(res.headers.get('content-length')) || 0;
      let got = 0;
      for await (const chunk of res.body) { await write(chunk); got += chunk.length; progress(size ? Math.floor((got / size) * 100) : -1); }
    }
    await new Promise((resolve, reject) => out.end(err => (err ? reject(err) : resolve())));
    if (hash.digest('hex') !== sha256) throw new Error('the downloaded file is damaged');
    fs.renameSync(part, file);
  } catch (e) {
    out.destroy();
    fs.rmSync(part, { force: true });
    throw e;
  }
}
// The checked update's installer, downloaded once into UPDATE_DIR.
async function downloadUpdate(progress) {
  const file = path.join(UPDATE_DIR, `Timesheet-${update.latest}-x64.msi`);
  if (!fs.existsSync(file)) await fetchChecked(file, update.msiFile ?? update.msiUrl, update.sha256, progress);
  return { file, version: update.latest };
}

// Backups to go back to (installer/revert.ps1, copied there at each start): this version's installer and the 2 before
// it, plus the data as it was before each update, in %LocalAppData%\Timesheet\Backups: outside the app folder, kept by
// an uninstall (the installer's "Remove everything" deletes them). started.txt: the version whose window last opened.
const BACKUP_DIR = path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'Timesheet', 'Backups');
const MARKER = path.join(BACKUP_DIR, 'started.txt'), REVERT = path.join(BACKUP_DIR, 'revert.ps1');
const backupVersions = () => {
  try { return [...new Set(fs.readdirSync(BACKUP_DIR).map(f => /^(?:Timesheet-|data-)(\d+\.\d+\.\d+)(?:-x64\.msi)?$/.exec(f)?.[1]).filter(Boolean))]; }
  catch { return []; }
};
const backupMsi = v => path.join(BACKUP_DIR, `Timesheet-${v}-x64.msi`);
async function keepBackups() {
  const v = app.getVersion(), own = backupMsi(v), updated = path.join(UPDATE_DIR, path.basename(own));
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  fs.copyFileSync(path.join(process.resourcesPath, 'revert.ps1'), REVERT);
  for (const old of U.backupsToRemove([...new Set([...backupVersions(), v])], v)) {
    fs.rmSync(backupMsi(old), { force: true });
    fs.rmSync(path.join(BACKUP_DIR, `data-${old}`), { recursive: true, force: true });
  }
  if (!fs.existsSync(own) && fs.existsSync(updated)) fs.copyFileSync(updated, own); // installed by the updater
  const fromRelease = async tag => { // a release's installer, checked against its latest.json
    const base = `https://github.com/SunlayGGX/timesheet/releases/download/${tag}/`;
    const info = await (await fetch(`${base}latest.json`, { signal: AbortSignal.timeout(15000) })).json();
    await fetchChecked(backupMsi(info.version), base + info.msi, info.sha256);
  };
  if (!fs.existsSync(own)) await fromRelease(`v${v}`).catch(() => { /* not released (a test build), or offline */ }); // installed by hand
  if (!U.olderBackups(backupVersions().filter(x => fs.existsSync(backupMsi(x))), v).length) { // nothing to go back to yet: the release before
    const r = await fetch('https://api.github.com/repos/SunlayGGX/timesheet/releases?per_page=30',
      { headers: { accept: 'application/vnd.github+json', 'user-agent': 'Timesheet' }, signal: AbortSignal.timeout(15000) });
    const tags = (await r.json()).map(x => String(x.tag_name).replace(/^v/, '')).filter(t => /^\d+\.\d+\.\d+$/.test(t));
    const prev = U.olderBackups(tags, v)[0];
    if (prev) await fromRelease(`v${prev}`);
  }
}
// Before an update: the data as it is now, next to this version's installer.
function snapshotData() {
  const dir = path.join(BACKUP_DIR, `data-${app.getVersion()}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of [local.file, db.file, path.join(dataDir, 'certificate.json')]) if (fs.existsSync(f)) fs.copyFileSync(f, path.join(dir, path.basename(f)));
}
// opts: see U.installScript (relaunch, background). The script also watches that the new version starts (revert.ps1).
function installUpdate({ file, version }, opts = {}) {
  try { snapshotData(); } catch { /* the update matters more than the copy */ }
  const watch = fs.existsSync(REVERT) && { version, marker: MARKER, revert: REVERT };
  const script = U.installScript({ msi: file, exe: process.execPath, log: path.join(UPDATE_DIR, 'install.log'), perUser: PER_USER, ...opts, watch });
  spawn('powershell.exe', U.launchArgs(script), { stdio: 'ignore', windowsHide: true });
}

// Downloads the MSI, checks it against latest.json, then either installs it silently and restarts, or opens the installer
// on its new-options page. Either way the installer closes the app itself when it starts copying files, so declining
// Windows' permission prompt leaves the app open.
handle('update:install', async () => {
  if (!update || update.mode === 'download') return { error: 'Check for updates first.' };
  let got, shown = -1;
  try { got = await downloadUpdate(pct => { if (pct !== shown) send('update-progress', (shown = pct)); }); }
  catch (e) { return { error: `Could not download the update: ${e.message}. Try again later.` }; }
  if (update.mode === 'wizard') {
    try { snapshotData(); } catch { /* as above */ }
    spawn('msiexec.exe', ['/i', got.file], { detached: true, stdio: 'ignore' }).unref();
    return { opened: true };
  }
  installUpdate(got);
  return { installing: true };
});

// Automatic updates (Settings, on unless turned off): checked a minute after start, then every 4 hours. A silent update of
// a per-user install downloads quietly and installs at a calm moment: Timesheet in the background and the computer idle
// for 15 minutes (it comes back in the background), or when the user quits. The others (Windows' permission prompt, new
// setup options, no latest.json) only get a notice. The version revert.ps1 went back from is skipped.
const IDLE_SECONDS = Number(process.env.TIMESHEET_UPDATE_IDLE) || 900; // testing: a shorter wait
let ready = null, told = null; // ready: { file, version } waiting for a calm moment
const autoOn = () => app.isPackaged && local.data.autoUpdate !== false;
const skipped = () => { try { return fs.readFileSync(path.join(BACKUP_DIR, 'skip-version.txt'), 'utf8').trim(); } catch { return ''; } };
async function autoUpdate() {
  if (!autoOn() || ready) return;
  const r = await checkUpdate();
  if (!r.newer || r.latest === skipped()) return;
  if (r.mode !== 'silent' || !PER_USER) { if (told !== r.latest) send('update-available', (told = r.latest)); return; }
  try { ready = await downloadUpdate(); } catch { /* tried again at the next check */ }
}
function calmInstall() {
  if (!ready || !autoOn() || win?.isVisible() || BrowserWindow.getAllWindows().length > 1 /* a question waits: askSubmit */ || powerMonitor.getSystemIdleTime() < IDLE_SECONDS) return;
  installUpdate(ready, { background: true });
  ready = null;
}

// Going back (Settings): revert.ps1 asks nothing more, uninstalls this version and installs the newest older backup.
handle('update:backups', () => ({ current: app.getVersion(), older: U.olderBackups(backupVersions().filter(v => fs.existsSync(backupMsi(v))), app.getVersion()) }));
handle('update:revert', () => { spawn('powershell.exe', U.launchArgs(`& ${U.q(REVERT)} -Yes`), { stdio: 'ignore', windowsHide: true }); });

// The update script starts Timesheet with --update-result=<code>: a new instance after the install, or this one (via
// second-instance) when the update was cancelled. Tell the user how it went, once, and remove the downloaded installer.
// revert.ps1 adds --reverted-from=<version left>.
const updateResult = argv => {
  const code = argv.find(a => a.startsWith('--update-result='))?.split('=')[1];
  if (!code) return null;
  const r = U.resultMessage(code, app.getVersion(), path.join(UPDATE_DIR, 'install.log'));
  const from = argv.find(a => a.startsWith('--reverted-from='))?.split('=')[1];
  if (from && r.ok) r.message = `Back to Timesheet ${app.getVersion()}. Automatic updates skip ${from}.`;
  if (r.ok) fs.rmSync(UPDATE_DIR, { recursive: true, force: true });
  return r;
};
handle('update:result', () => updateResult(process.argv));

// Employee: talk to the employer's server
handle('remote', async (method, route, body, creds = local.data.server) => {
  if (!creds) return { offline: true, error: 'Not connected' };
  if (!creds.fingerprint) return { status: 401, body: null }; // code from 0.0.3 or older (plain HTTP): needs a new one
  try {
    const res = await employerRequest(creds, method, route, { body: body ?? undefined, signal: AbortSignal.timeout(8000) });
    res.setEncoding('utf8');
    let text = '';
    for await (const chunk of res) text += chunk;
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.statusCode, body: json };
  } catch (e) {
    return { offline: true, error: unreachable(e, creds.url) };
  }
});

// Employer: the database lives here
handle('db:get', () => ({
  ...db.data, serverError, dbFile: db.file, hostname: os.hostname(), adapters: adapters(os.networkInterfaces()),
  address: publicAddress(db.data.settings, os.networkInterfaces(), os.hostname()), fingerprint: serverCert().fingerprint,
  holidays: holidays(), live: server?.live() ?? {},
}));
// Contract terms sent by the employer's forms, checked. Returns an error message or the clean terms.
function contractTerms(t) {
  const hours = Number(t.hours), workingDays = Number(t.workingDays), vacationHours = Number(t.vacationHours || 0), illnessHours = Number(t.illnessHours || 0);
  if (!(hours > 0 && hours <= 168)) return 'Weekly hours must be between 0 and 168.';
  if (!(Number.isInteger(workingDays) && workingDays >= 1 && workingDays <= 7)) return 'Working days must be a whole number from 1 to 7.';
  if (!(vacationHours >= 0 && vacationHours <= 2000 && illnessHours >= 0 && illnessHours <= 2000)) return 'Vacation and illness hours must be between 0 and 2000 a year.';
  return { hours, workingDays, vacationHours, illnessHours };
}

// Name, start date, debt limits, and a correction of the contract in force today (or the first one, before it starts).
// A change from a given date is a new contract: db:addContract.
handle('db:saveEmployee', e => {
  const name = String(e.name ?? '').trim().slice(0, 100), terms = contractTerms(e);
  if (!name) return { error: 'Enter a name.' };
  if (typeof terms === 'string') return { error: terms };
  if (!L.isDate(e.startDate)) return { error: 'Pick the contract start date.' };
  let emp = db.data.employees.find(x => x.id === e.id);
  if (emp) {
    if (emp.contracts[1] && e.startDate >= emp.contracts[1].from) return { error: `The start date must be before the next contract (${emp.contracts[1].from}).` };
    Object.assign(L.currentContract(emp), terms);
    emp.contracts[0].from = e.startDate;
    Object.assign(emp, { name, startDate: e.startDate, debtLimits: e.debtLimits !== false });
  } else {
    db.data.employees.push(emp = { id: crypto.randomUUID(), token: newToken(), name, startDate: e.startDate, debtLimits: e.debtLimits !== false,
      contracts: [{ from: e.startDate, ...terms }] });
  }
  db.save();
  pushToEmployees();
  return emp;
});
// New contract from a date: the one before ends the day before. Same date as an existing change: replaces it.
handle('db:addContract', (id, c) => {
  const emp = db.data.employees.find(x => x.id === id), terms = contractTerms(c);
  if (!emp) return { error: 'Unknown employee' };
  if (typeof terms === 'string') return { error: terms };
  if (!L.isDate(c.from) || c.from <= emp.contracts[0].from) return { error: `Pick a date after the contract start (${emp.contracts[0].from}).` };
  emp.contracts = [...emp.contracts.filter(x => x.from !== c.from), { from: c.from, ...terms }].sort((a, b) => a.from.localeCompare(b.from));
  db.save();
  pushToEmployees();
  return {};
});
handle('db:deleteContract', (id, from) => {
  const emp = db.data.employees.find(x => x.id === id);
  if (!emp || from === emp.contracts[0].from) return { error: "The first contract can't be removed." };
  emp.contracts = emp.contracts.filter(x => x.from !== from);
  db.save();
  pushToEmployees();
  return {};
});
handle('db:regenerate', id => {
  const emp = db.data.employees.find(x => x.id === id);
  emp.token = newToken();
  db.save();
  pushToEmployees(); // closes the old code's connection
});
handle('db:deleteEmployee', id => {
  db.data.employees = db.data.employees.filter(x => x.id !== id);
  delete db.data.weeks[id];
  db.data.grants = db.data.grants.filter(g => g.employeeId !== id);
  db.data.requests = db.data.requests.filter(r => r.employeeId !== id);
  db.save();
  pushToEmployees();
});
handle('db:review', (id, ws, status, comment) => {
  let doc;
  try { doc = review(db, id, ws, status, comment); } catch (e) { return { error: e.message }; }
  pushToEmployees();
  if (status !== 'approved') return {};
  try { return { exported: exportWeek(db.data.employees.find(x => x.id === id), ws, doc) }; }
  catch (e) { return { error: `Approved, but the export failed: ${e.message}` }; }
});
handle('db:settings', s => {
  const port = Number(s.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return { error: 'Port must be between 1024 and 65535.' };
  const restart = port !== db.data.settings.port;
  const adapter = String(s.adapter ?? ''), host = String(s.host ?? '').trim();
  if (adapter === 'custom' && !host) return { error: 'Type the custom address, or pick another option.' };
  Object.assign(db.data.settings, { port, adapter, host, exportDir: String(s.exportDir || db.data.settings.exportDir) });
  db.save();
  if (restart) startServer();
  return {};
});
// Company rules: holiday calendar, weekdays, vacation notice, hours debt limits (hours; empty = off).
handle('db:company', c => {
  const notice = Number(c.vacationNoticeDays), limit = v => (v === '' || v == null ? null : Number(v));
  const debtSoft = limit(c.debtSoft), debtHard = limit(c.debtHard);
  if (!(Number.isInteger(notice) && notice >= 0 && notice <= 365)) return { error: 'Vacation notice must be 0 to 365 days.' };
  if ([debtSoft, debtHard].some(v => v !== null && !(v > 0 && v <= 10000))) return { error: 'Debt limits are hours above 0, or empty to turn them off.' };
  if (debtSoft !== null && debtHard !== null && debtSoft >= debtHard) return { error: 'The soft limit must be lower than the hard limit.' };
  const h = c.holidays ?? {}, given = (h.given ?? []).filter(g => L.isDate(g.date) && String(g.name ?? '').trim());
  if (given.length !== (h.given ?? []).length) return { error: 'Each given day needs a date and a name.' };
  const weekDays = [...new Set((c.weekDays ?? []).map(Number))].filter(i => Number.isInteger(i) && i >= 0 && i <= 6).sort();
  if (!weekDays.length) return { error: 'Tick at least one weekday.' };
  Object.assign(db.data.settings, {
    vacationNoticeDays: notice, debtSoft, debtHard, weekDays,
    holidays: {
      country: String(h.country ?? ''), state: String(h.state ?? ''), region: String(h.region ?? ''),
      optional: (h.optional ?? []).map(String), given: given.map(g => ({ date: g.date, name: String(g.name).trim().slice(0, 100) })),
    },
  });
  db.save();
  pushToEmployees();
  return {};
});
// Choices for the calendar pickers, and the year's holidays of the chosen place (public ones are always counted).
handle('holidays:options', (country, state, region) => {
  const hd = new Holidays();
  const out = { countries: hd.getCountries('en') ?? {}, states: country ? hd.getStates(country, 'en') ?? {} : {}, regions: country && state ? hd.getRegions(country, state, 'en') ?? {} : {}, list: [] };
  if (country) {
    const place = new Holidays(country, state || undefined, region || undefined);
    const year = new Date().getFullYear(), seen = new Set();
    for (const x of [...place.getHolidays(year, 'en'), ...place.getHolidays(year + 1, 'en')]) {
      if (seen.has(x.rule)) continue;
      seen.add(x.rule);
      out.list.push({ rule: x.rule, name: x.name, date: x.date.slice(0, 10), type: x.type });
    }
  }
  return out;
});
// Hours given to one or more employees, in a leave bucket, optionally until a date.
handle('db:grant', g => {
  const minutes = Math.round(Number(g.hours) * 60), ids = (g.employeeIds ?? []).filter(id => db.data.employees.some(e => e.id === id));
  if (!ids.length) return { error: 'Pick at least one employee.' };
  if (!L.BUCKETS.includes(g.bucket)) return { error: 'Pick where the hours go.' };
  if (!(minutes > 0 && minutes <= 2000 * 60)) return { error: 'Hours must be above 0.' };
  if (g.expires && !L.isDate(g.expires)) return { error: 'Pick a valid expiry date, or leave it empty.' };
  for (const employeeId of ids) {
    db.data.grants.push({ id: crypto.randomUUID(), employeeId, bucket: g.bucket, minutes, date: L.today(), expires: g.expires || null, note: String(g.note ?? '').slice(0, 200) });
  }
  db.save();
  pushToEmployees();
  return { count: ids.length };
});
handle('db:deleteGrant', id => {
  db.data.grants = db.data.grants.filter(g => g.id !== id);
  db.save();
  pushToEmployees();
});
handle('db:reviewRequest', (id, status, comment) => {
  let r;
  try { r = reviewRequest(db, id, status, comment, holidays()); } catch (e) { return { error: e.message }; }
  pushToEmployees();
  return { filled: r.filled };
});
// The employer's part of a week goal (date null) or a day goal.
handle('db:goal', (empId, ws, date, text) => {
  if (!L.isWeekStart(ws) || (date && !L.weekDays(ws).includes(date))) return { error: 'Invalid day' };
  if (L.isPastWeek(ws)) return { error: "The goals of a past week can't be changed." };
  const doc = L.normalizeWeek((db.data.weeks[empId] ??= {})[ws] ??= { entries: [] }, ws);
  doc.goals ??= { week: { employer: '', employee: '' }, days: {} };
  const slot = date ? (doc.goals.days[date] ??= { employer: '', employee: '' }) : doc.goals.week;
  slot.employer = String(text ?? '').slice(0, L.GOAL_MAX);
  db.save();
  pushToEmployees();
  return {};
});
// Asks the employee to submit a past week: a dialog on their computer, when their Timesheet is on.
handle('db:askSubmit', (empId, ws) => {
  const emp = db.data.employees.find(e => e.id === empId), timer = server?.live()[empId];
  if (!emp || !L.unsubmitted(emp, db.data.weeks[empId] ?? {}, holidays()).some(u => u.ws === ws)) return { error: 'This week is already submitted.' };
  if (!timer) return { error: `${emp.name}'s Timesheet isn't connected right now: ask again when it is.` };
  if (timer === 'old') return { error: `${emp.name} has an older Timesheet: it must be updated to 0.6.0 first.` };
  server.ask(empId, ws);
  return {};
});

// Encrypted backup of the whole employer database (and the server certificate, so connection codes keep working).
// The key exists only in the export dialog.
handle('db:export', async () => {
  const { filePath } = await dialog.showSaveDialog(win, { defaultPath: `timesheet-backup-${L.today()}.tsdb`, filters: [{ name: 'Timesheet backup', extensions: ['tsdb'] }] });
  if (!filePath) return null;
  const { bytes, key } = exportBackup({ db: db.data, tls: { key: serverCert().key, cert: serverCert().cert } }, app.getVersion());
  fs.writeFileSync(filePath, bytes);
  return { key, file: filePath };
});
handle('db:pickBackup', async () => (await dialog.showOpenDialog(win, { defaultPath: app.getPath('documents'), filters: [{ name: 'Timesheet backup', extensions: ['tsdb'] }], properties: ['openFile'] })).filePaths[0] ?? null);
handle('db:import', (file, key, apply) => {
  let backup;
  try { backup = readBackup(fs.readFileSync(file), key, app.getVersion()); } catch (e) { return { error: e.message }; }
  if (!apply) return { employees: backup.db.employees.length, app: backup.meta.app, created: backup.meta.created };
  if (fs.existsSync(db.file)) fs.copyFileSync(db.file, `${db.file}.before-import-${Date.now()}`); // the replaced database stays on disk
  db.data = migrate(backup.db);
  db.save();
  if (backup.tls) {
    const c = store('certificate.json', null, dataDir);
    c.data = backup.tls;
    c.save();
    identity = null;
  }
  holidayCache = {};
  startServer();
  return { employees: db.data.employees.length };
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv) => { showWindow(); const r = updateResult(argv); if (r) send('update-done', r); });
  app.whenReady().then(() => {
    local = store('local.json', { role: null, server: null, cache: { employee: null, weeks: {} }, dirty: {}, timer: null });
    if (!local.data.role) { // role picked in the MSI installer (setup.ini next to the exe) skips the first-run role screen
      const role = /^Role=(employer|employee)\s*$/mi.exec(setupIni())?.[1].toLowerCase();
      if (role) { local.data.role = role; local.save(); }
    }
    const iniDir = /^DataDir=(.+?)\s*$/mi.exec(setupIni())?.[1];
    dataDir = path.resolve((!process.env.TIMESHEET_DATA_DIR && iniDir) || app.getPath('userData'));
    moveData(local.data.dataDir ?? app.getPath('userData'), dataDir); // remembered per user: the folder can change again later
    if (local.data.dataDir !== dataDir) { local.data.dataDir = dataDir; local.save(); }
    db = store('database.json', {
      employees: [], weeks: {},
      settings: { port: 4780, host: '', exportDir: path.join(app.getPath('documents'), 'Timesheets') },
    }, dataDir);
    migrate(db.data);
    nativeTheme.themeSource = local.data.theme || 'system';
    nativeTheme.on('updated', () => {
      const c = colors();
      win?.setTitleBarOverlay({ color: c.bar, symbolColor: c.symbols });
      win?.setBackgroundColor(c.bg);
    });
    powerMonitor.on('resume', () => { if (local.data.role === 'employee') connectEvents(); });
    if (local.data.role === 'employer') startServer();
    createWindow();
    if (app.isPackaged) {
      keepBackups().catch(() => { /* offline: tried again at the next start */ });
      setTimeout(autoUpdate, 60000);
      setInterval(autoUpdate, 4 * 3600000);
      setInterval(calmInstall, 60000);
    }
  }).catch(e => { // e.g. a database folder this user can't open: say so instead of starting with no window
    dialog.showErrorBox('Timesheet could not start', e.message);
    app.exit(1);
  });
  app.on('window-all-closed', () => app.quit());
}
