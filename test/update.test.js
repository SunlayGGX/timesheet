const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const U = require('../update');

test('update: new setup options are the ones added since the installed settings, across skipped versions', () => {
  const list = [
    { since: 1, options: ['Setup type', 'Install folder'] },
    { since: 3, options: ['Start with Windows'] },
    { since: 2, options: ['Language'] },
  ];
  assert.equal(U.settingsVersion(list), 3);
  assert.deepEqual(U.newOptions(1, list), ['Language', 'Start with Windows']); // 2 and 3, in order
  assert.deepEqual(U.newOptions(2, list), ['Start with Windows']);
  assert.deepEqual(U.newOptions(3, list), []); // nothing new: silent update
  assert.equal(U.settingsVersion([]), 1);
  const employer = [...list, { since: 4, options: ['Database folder'], role: 'employer' }];
  assert.deepEqual(U.newOptions(3, employer, 'employer'), ['Database folder']);
  assert.deepEqual(U.newOptions(3, employer, 'employee'), []); // not asked of an employee: silent update
});

test('update: install script keeps the install scope, quotes paths and always restarts the app with the result', () => {
  const s = U.installScript({ msi: String.raw`C:\Users\O'Brien\Temp\Timesheet-1.0.0-x64.msi`, exe: String.raw`C:\Program Files\Timesheet\Timesheet.exe`, log: String.raw`C:\Users\O'Brien\Temp\install.log` });
  assert.match(s, /O''Brien\\Temp\\Timesheet-1\.0\.0-x64\.msi" \/qn \/norestart/);
  assert.match(s, /MSIINSTALLPERUSER="" \/l\*v .*' -Verb RunAs -Wait -PassThru/); // installed for all users: elevated, same scope
  assert.match(s, /Start-Process -FilePath 'C:\\Program Files\\Timesheet\\Timesheet\.exe' -ArgumentList "--update-result=\$code"$/);
  const mine = U.installScript({ msi: String.raw`C:\x.msi`, exe: String.raw`C:\t.exe`, log: String.raw`C:\l.txt`, perUser: true });
  assert.match(mine, /MSIINSTALLPERUSER=1 \/l\*v "C:\\l\.txt"' -Wait -PassThru/); // only for me: no administrator prompt
  assert.doesNotMatch(mine, /RunAs/);
  // the encoded scripts are valid PowerShell (parsed, not run)
  for (const script of [s, mine]) {
    const parse = `$e=$null;[void][System.Management.Automation.Language.Parser]::ParseInput([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${U.encodeScript(script)}')),[ref]$null,[ref]$e);$e.Count`;
    assert.equal(execFileSync('powershell.exe', ['-NoProfile', '-Command', parse]).toString().trim(), '0');
  }
});

test('update: the app hands the encoded script to a hidden PowerShell', () => {
  const a = U.launchArgs('Write-Output hi');
  assert.equal(a[a.length - 2], '-Command');
  assert.match(a.at(-1), /^Start-Process powershell\.exe -WindowStyle Hidden -ArgumentList .*'-EncodedCommand','[A-Za-z0-9+/=]+'$/);
});

test('update: result messages', () => {
  assert.equal(U.resultMessage('0', '1.0.0', 'x').ok, true);
  assert.match(U.resultMessage('cancelled', '1.0.0', 'x').message, /nothing was changed/);
  assert.match(U.resultMessage('1603', '1.0.0', String.raw`C:\log.txt`).message, /error 1603.*C:\\log\.txt/);
});

test('update: quit installs without restarting; background and the start watch go with a restart', () => {
  const base = { msi: String.raw`C:\x.msi`, exe: String.raw`C:\t.exe`, log: String.raw`C:\l.txt`, perUser: true };
  const watch = { version: '1.2.0', marker: String.raw`C:\B\started.txt`, revert: String.raw`C:\B\revert.ps1` };
  const quit = U.installScript({ ...base, relaunch: false, watch });
  assert.doesNotMatch(quit, /Start-Process -FilePath 'C:\\t\.exe'/);
  assert.doesNotMatch(quit, /revert\.ps1/); // nothing started: nothing to watch
  const bg = U.installScript({ ...base, background: true, watch });
  assert.match(bg, /--update-result=\$code --background"/);
  assert.match(bg, /Remove-Item -LiteralPath 'C:\\B\\started\.txt'/); // before the install: only the new version writes it
  assert.match(bg, /-eq '1\.2\.0'/);
  assert.match(bg, /& 'C:\\B\\revert\.ps1' -Auto/);
  for (const script of [quit, bg]) {
    const parse = `$e=$null;[void][System.Management.Automation.Language.Parser]::ParseInput([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${U.encodeScript(script)}')),[ref]$null,[ref]$e);$e.Count`;
    assert.equal(execFileSync('powershell.exe', ['-NoProfile', '-Command', parse]).toString().trim(), '0');
  }
});

test('update: backups keep the running version and the 2 before it, never a newer one', () => {
  assert.deepEqual(U.backupsToRemove(['0.3.9', '0.4.0', '0.4.1', '0.5.0', '0.5.1', '0.10.0'], '0.5.0').sort(), ['0.10.0', '0.3.9', '0.5.1']);
  assert.deepEqual(U.backupsToRemove(['0.4.1'], '0.5.0'), []);
  assert.deepEqual(U.olderBackups(['0.4.0', '0.5.0', '0.4.1', '0.10.0'], '0.10.0'), ['0.5.0', '0.4.1', '0.4.0']); // numbers, not text
});

test('update: revert.ps1 is valid PowerShell', () => {
  const file = require('node:path').join(__dirname, '..', 'installer', 'revert.ps1');
  const parse = `$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${file}',[ref]$null,[ref]$e);$e.Count`;
  assert.equal(execFileSync('powershell.exe', ['-NoProfile', '-Command', parse]).toString().trim(), '0');
});
