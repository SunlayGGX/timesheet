// In-app updates. Each release carries latest.json: { version, msi, sha256, installerSettings }.
// installerSettings lists the installer's setup options by the settings version that introduced them:
// [{ since: 1, options: ['Setup type', ...] }, { since: 2, options: ['New option'], role: 'employer' }] (role: only asked of it).
// An update with no option newer than the installed app's settings installs silently and restarts the app; otherwise
// the installer opens on a page listing only the options added since, every skipped version included.

const settingsVersion = list => Math.max(1, ...list.map(s => s.since));
// Options added after settings version `own` that concern `role`, oldest first.
const newOptions = (own, list, role) => list.filter(s => s.since > own && (!s.role || s.role === role))
  .sort((a, b) => a.since - b.since).flatMap(s => s.options);

// PowerShell run after the app hands over: silent install, then the app starts again and reports the result (msiexec exit
// code, or "cancelled" when Windows' permission prompt was declined). A per-user install needs no administrator rights,
// so no prompt; a per-machine one is elevated.
function installScript({ msi, exe, log, perUser = false }) {
  const q = s => `'${String(s).replace(/'/g, "''")}'`;
  const args = `/i "${msi}" /qn /norestart ${perUser ? 'MSIINSTALLPERUSER=1' : 'MSIINSTALLPERUSER=""'} /l*v "${log}"`;
  return [
    "$code = 'cancelled'",
    `try { $p = Start-Process -FilePath 'msiexec.exe' -ArgumentList ${q(args)}${perUser ? '' : ' -Verb RunAs'} -Wait -PassThru; $code = $p.ExitCode } catch { }`,
    `Start-Process -FilePath ${q(exe)} -ArgumentList "--update-result=$code"`,
  ].join('\n');
}
const encodeScript = s => Buffer.from(s, 'utf16le').toString('base64'); // for powershell -EncodedCommand
// Arguments for the PowerShell the app starts: it only hands the script to a second, hidden PowerShell, which outlives the
// app (Node kills its own children when it exits, and a fully detached PowerShell exits without running anything).
const launchArgs = script => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command',
  `Start-Process powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand','${encodeScript(script)}'`];

// What the app tells the user after an update attempt.
function resultMessage(code, version, log) {
  if (code === '0') return { ok: true, message: `Timesheet updated to ${version}.` };
  if (code === '3010') return { ok: true, message: `Timesheet updated to ${version}. Restart Windows to finish.` };
  if (code === 'cancelled' || code === '1602') return { ok: false, message: 'Update cancelled: nothing was changed.' };
  if (code === '1618') return { ok: false, message: 'Another installation is running on this computer. Try the update again in a few minutes.' };
  return { ok: false, message: `The update failed (error ${code}); nothing was changed. Details: ${log}` };
}

module.exports = { settingsVersion, newOptions, installScript, encodeScript, launchArgs, resultMessage };
