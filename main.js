const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, nativeTheme, powerMonitor } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const L = require('./src/logic');
const { createServer, review, adapters, publicAddress, makeCertificate, certFingerprint, employerRequest, unreachable } = require('./server');
// A computer name often resolves to an IPv6 link-local address first, which Node can't use (it drops the zone): try IPv4 first.
require('node:dns').setDefaultResultOrder('ipv4first');

if (process.env.TIMESHEET_DATA_DIR) app.setPath('userData', path.resolve(process.env.TIMESHEET_DATA_DIR));
app.setAppUserModelId('app.timesheet.desktop');

let win, local, db, server, serverError = null;

// JSON file with atomic writes; an unreadable file is moved aside, never overwritten.
function store(name, fallback) {
  const file = path.join(app.getPath('userData'), name);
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
    const s = store('certificate.json', null);
    if (!s.data) { s.data = makeCertificate(); s.save(); }
    identity = { ...s.data, fingerprint: certFingerprint(s.data.cert) };
  }
  return identity;
}

function startServer() {
  if (!fs.existsSync(db.file)) db.save();
  server?.close();
  server?.closeAllConnections();
  serverError = null;
  server = createServer(db, serverCert(), notify);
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
  fs.writeFileSync(`${base}.json`, JSON.stringify(L.exportJSON(emp, ws, doc), null, 2));
  fs.writeFileSync(`${base}.csv`, L.toCSV(emp, ws, doc));
  return dir;
}

// Employee: one long-lived connection to the employer. The first message is the full pull,
// then the employer pushes fresh data whenever something changes. Reconnects on its own.
let events = null;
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
      const res = await employerRequest(creds, 'GET', '/api/events', { signal: ctl.signal });
      if (res.statusCode === 401) { clearTimeout(watchdog); res.destroy(); return send('remote-status', 'denied'); }
      if (res.statusCode !== 200) throw new Error(`HTTP ${res.statusCode}`);
      send('remote-status', 'online');
      res.setEncoding('utf8');
      let buffer = '';
      for await (const chunk of res) {
        alive();
        buffer += chunk;
        for (let i; (i = buffer.indexOf('\n\n')) >= 0; buffer = buffer.slice(i + 2)) {
          const data = buffer.slice(0, i).split('\n').filter(l => l.startsWith('data: ')).map(l => l.slice(6)).join('\n');
          if (data) send('remote-snapshot', JSON.parse(data));
        }
      }
    } catch { /* offline, aborted or dropped: handled below */ }
    clearTimeout(watchdog);
    if (events !== ctl) return; // replaced by a newer connection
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
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
}

const handle = (channel, fn) => ipcMain.handle(channel, (_e, ...args) => fn(...args));

// Both roles
handle('local:get', () => local.data);
handle('local:save', data => {
  local.data = data;
  local.save();
  nativeTheme.themeSource = data.theme || 'system';
  if (data.role === 'employer' && !server) startServer();
});
handle('events:start', connectEvents);
handle('pickDir', async () => (await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] })).filePaths[0]);
handle('openPath', p => { fs.mkdirSync(p, { recursive: true }); return shell.openPath(p); });
handle('showFile', p => shell.showItemInFolder(p));
handle('copy', text => clipboard.writeText(text));
handle('relaunch', () => { app.relaunch(); app.exit(0); });

// Check for updates: compare this build with the latest GitHub release. Only the release link it found can be opened.
let updateUrl = null;
handle('update:check', async () => {
  try {
    const r = await fetch('https://api.github.com/repos/SunlayGGX/timesheet/releases/latest',
      { headers: { accept: 'application/vnd.github+json', 'user-agent': 'Timesheet' }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return { error: `Could not check for updates (GitHub answered ${r.status}).` };
    const rel = await r.json(), latest = String(rel.tag_name ?? '').replace(/^v/, ''), current = app.getVersion();
    updateUrl = rel.assets?.find(a => a.name.endsWith('.msi'))?.browser_download_url ?? rel.html_url;
    return { current, latest, newer: L.isNewer(latest, current) };
  } catch {
    return { error: 'Could not reach GitHub. Check the internet connection and try again.' };
  }
});
handle('update:open', () => updateUrl?.startsWith('https://github.com/') && shell.openExternal(updateUrl));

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
}));
handle('db:saveEmployee', e => {
  const name = String(e.name ?? '').trim().slice(0, 100), contractHours = Number(e.contractHours), workingDays = Number(e.workingDays);
  if (!name) return { error: 'Enter a name.' };
  if (!(contractHours > 0 && contractHours <= 168)) return { error: 'Weekly hours must be between 0 and 168.' };
  if (!(Number.isInteger(workingDays) && workingDays >= 1 && workingDays <= 7)) return { error: 'Working days must be a whole number from 1 to 7.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.startWeek)) return { error: 'Pick a start date.' };
  const fields = { name, contractHours, workingDays, startWeek: L.mondayOf(e.startWeek) };
  let emp = db.data.employees.find(x => x.id === e.id);
  if (emp) Object.assign(emp, fields);
  else db.data.employees.push(emp = { id: crypto.randomUUID(), token: newToken(), ...fields });
  db.save();
  pushToEmployees();
  return emp;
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

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.focus(); });
  app.whenReady().then(() => {
    local = store('local.json', { role: null, server: null, cache: { employee: null, weeks: {} }, dirty: {}, timer: null });
    if (!local.data.role) { // role picked in the MSI installer (setup.ini next to the exe) skips the first-run role screen
      let ini = '';
      try { ini = fs.readFileSync(path.join(path.dirname(process.execPath), 'setup.ini'), 'utf8'); } catch {}
      const role = /^Role=(employer|employee)\s*$/mi.exec(ini)?.[1].toLowerCase();
      if (role) { local.data.role = role; local.save(); }
    }
    db = store('database.json', {
      employees: [], weeks: {},
      settings: { port: 4780, host: '', exportDir: path.join(app.getPath('documents'), 'Timesheets') },
    });
    nativeTheme.themeSource = local.data.theme || 'system';
    nativeTheme.on('updated', () => {
      const c = colors();
      win?.setTitleBarOverlay({ color: c.bar, symbolColor: c.symbols });
      win?.setBackgroundColor(c.bg);
    });
    powerMonitor.on('resume', () => { if (local.data.role === 'employee') connectEvents(); });
    if (local.data.role === 'employer') startServer();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
