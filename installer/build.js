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
run('build', 'installer/FolderPicker', '-c', 'Release', '-nologo', '-v', 'q'); // the wizard's folder dialog (custom action)
run('wix', 'extension', 'add', ...exts.map(e => `${e}/${WIX}`));
const msi = `Timesheet-${version}-x64.msi`;
// EmployeeSettings: the settings version without the employer-only options ("role": "employer").
run('wix', 'build', 'installer/Timesheet.wxs', '-arch', 'x64', '-d', `Version=${version}`, '-d', `Settings=${settingsVersion(installerSettings)}`,
  '-d', `EmployeeSettings=${settingsVersion(installerSettings.filter(s => s.role !== 'employer'))}`,
  '-bindpath', `app=${path.join(root, 'dist', 'win-unpacked')}`, ...exts.flatMap(e => ['-ext', `${e}/${WIX}`]),
  '-o', `dist/${msi}`);

// WiX gives a dual-purpose package MSIINSTALLPERUSER=1, so a silent install with no scope would be per-user, and an
// all-users copy updated that way would end up installed twice (Windows can't upgrade across scopes). Without it, a
// silent install is for all users like every version before 0.2.2; per-user takes MSIINSTALLPERUSER=1 or the wizard.
execFileSync('powershell.exe', ['-NoProfile', '-Command', `
  $i = New-Object -ComObject WindowsInstaller.Installer
  $db = $i.GetType().InvokeMember('OpenDatabase', 'InvokeMethod', $null, $i, @('${path.join(root, 'dist', msi)}', 1))
  $v = $db.GetType().InvokeMember('OpenView', 'InvokeMethod', $null, $db, @("DELETE FROM Property WHERE Property='MSIINSTALLPERUSER'"))
  $v.GetType().InvokeMember('Execute', 'InvokeMethod', $null, $v, $null)
  $v.GetType().InvokeMember('Close', 'InvokeMethod', $null, $v, $null)
  # Word Count bit 8: the package doesn't require elevation, so a per-user install runs without a Windows prompt
  # (an all-users one still asks, when it starts installing).
  $si = $db.GetType().InvokeMember('SummaryInformation', 'GetProperty', $null, $db, @(1))
  $wc = $si.GetType().InvokeMember('Property', 'GetProperty', $null, $si, @(15))
  $si.GetType().InvokeMember('Property', 'SetProperty', $null, $si, @(15, ($wc -bor 8)))
  $si.GetType().InvokeMember('Persist', 'InvokeMethod', $null, $si, $null)
  $db.GetType().InvokeMember('Commit', 'InvokeMethod', $null, $db, $null)`], { stdio: 'inherit' });

const sha256 = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'dist', msi))).digest('hex');
fs.writeFileSync(path.join(root, 'dist', 'latest.json'), JSON.stringify({ version, msi, sha256, installerSettings }, null, 2));
