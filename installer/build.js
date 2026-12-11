// Builds dist/Timesheet-<version>-x64.msi from the unpacked Electron app (run `electron-builder --win --dir` first).
// WiX 5 is pinned in dotnet-tools.json: it is MS-RL; WiX 6+ needs an OSMF agreement.
// Also writes dist/latest.json, the release asset the app reads to update itself (see update.js).
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const pkg = require('../package.json');
const { settingsVersion } = require('../update');

// MSI_VERSION / MSI_SETTINGS: test builds only (an "update" of the same app).
const version = process.env.MSI_VERSION || pkg.version;
const installerSettings = process.env.MSI_SETTINGS ? JSON.parse(process.env.MSI_SETTINGS) : pkg.installerSettings;

const WIX = '5.0.2';
const exts = ['WixToolset.UI.wixext', 'WixToolset.Util.wixext', 'WixToolset.Firewall.wixext'];
const root = path.join(__dirname, '..');
const run = (...args) => execFileSync('dotnet', args, { cwd: root, stdio: 'inherit' });

run('tool', 'restore');
run('wix', 'extension', 'add', ...exts.map(e => `${e}/${WIX}`));
const msi = `Timesheet-${version}-x64.msi`;
run('wix', 'build', 'installer/Timesheet.wxs', '-arch', 'x64', '-d', `Version=${version}`, '-d', `Settings=${settingsVersion(installerSettings)}`,
  '-bindpath', `app=${path.join(root, 'dist', 'win-unpacked')}`, ...exts.flatMap(e => ['-ext', `${e}/${WIX}`]),
  '-o', `dist/${msi}`);

const sha256 = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'dist', msi))).digest('hex');
fs.writeFileSync(path.join(root, 'dist', 'latest.json'), JSON.stringify({ version, msi, sha256, installerSettings }, null, 2));
