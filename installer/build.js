// Builds dist/Timesheet-<version>-x64.msi from the unpacked Electron app (run `electron-builder --win --dir` first).
// WiX 5 is pinned in dotnet-tools.json: it is MS-RL; WiX 6+ needs an OSMF agreement.
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { version } = require('../package.json');

const WIX = '5.0.2';
const exts = ['WixToolset.UI.wixext', 'WixToolset.Util.wixext', 'WixToolset.Firewall.wixext'];
const root = path.join(__dirname, '..');
const run = (...args) => execFileSync('dotnet', args, { cwd: root, stdio: 'inherit' });

run('tool', 'restore');
run('wix', 'extension', 'add', ...exts.map(e => `${e}/${WIX}`));
run('wix', 'build', 'installer/Timesheet.wxs', '-arch', 'x64', '-d', `Version=${version}`,
  '-bindpath', `app=${path.join(root, 'dist', 'win-unpacked')}`, ...exts.flatMap(e => ['-ext', `${e}/${WIX}`]),
  '-o', `dist/Timesheet-${version}-x64.msi`);
