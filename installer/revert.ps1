# Goes back to the newest saved Timesheet installer older than the installed version. Windows Installer refuses to
# install an older version over a newer one, so: uninstall the installed version (data and backups are kept), install
# the older one silently with the same setup choices (read from Software\Timesheet before the uninstall removes them),
# then start it. Automatic updates then skip the version left (skip-version.txt).
# The app copies this script next to its backup installers (%LocalAppData%\Timesheet\Backups) at each start, so it still
# works when the installed version doesn't start. Run by the Start menu shortcut (asks first), from Settings (-Yes) or
# by the updater when an updated version didn't start (-Auto).
param([switch]$Yes, [switch]$Auto)

$dir = $PSScriptRoot
$shell = New-Object -ComObject WScript.Shell
function Say([string]$text, [int]$buttons = 0) { $shell.Popup($text, 0, 'Timesheet', $buttons + 4096) } # 4096: on top of every window

$installer = New-Object -ComObject WindowsInstaller.Installer
$product = @($installer.RelatedProducts('{8907854E-4322-477C-9A43-CE2D0E79A9C8}'))[0]
if (-not $product) { Say 'Timesheet is not installed.' 48 | Out-Null; exit 1 }
$current = [version]$installer.ProductInfo($product, 'VersionString')
$older = Get-ChildItem -LiteralPath $dir -Filter 'Timesheet-*-x64.msi' | ForEach-Object {
  if ($_.Name -match '^Timesheet-(\d+\.\d+\.\d+)-x64\.msi$' -and [version]$Matches[1] -lt $current) {
    [pscustomobject]@{ File = $_.FullName; Version = [version]$Matches[1] }
  }
} | Sort-Object Version -Descending | Select-Object -First 1
if (-not $older) { Say "No installer of a version older than $current is saved in $dir." 48 | Out-Null; exit 1 }
if (-not $Yes -and -not $Auto) {
  $answer = Say "Go back from Timesheet $current to $($older.Version)?`n`nYour timesheets and settings are kept. Timesheet closes and reopens; automatic updates skip $current." 33
  if ($answer -ne 1) { exit 0 }
}

# Scope and setup choices of the installed copy
$perUser = $installer.ProductInfo($product, 'AssignmentType') -eq '0'
$key = $(if ($perUser) { 'HKCU:\Software\Timesheet' } else { 'HKLM:\Software\Timesheet' })
$reg = Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue
$props = @($(if ($perUser) { 'MSIINSTALLPERUSER=1' } else { 'MSIINSTALLPERUSER=""' }))
if ($reg.Role) { $props += "ROLE=$($reg.Role)" }
if ($reg.InstallDir) { $props += "INSTALLFOLDER=`"$($reg.InstallDir.TrimEnd('\'))`"" }
if ($reg.DataDir) { $props += "DATAFOLDER=`"$($reg.DataDir.TrimEnd('\'))`"" }
if ($reg.DesktopShortcut -eq '0') { $props += 'DESKTOP_SHORTCUT=""' }
if ($reg.FirewallChoice -eq '0') { $props += 'FIREWALL_RULE=""' }
Set-Content -LiteralPath (Join-Path $dir 'skip-version.txt') -Value "$current"

# Uninstall, then install the older version; if that fails, put the current one back when its installer is saved.
$result = Join-Path $dir 'revert-result.txt'
$q = { param($s) "'" + ($s -replace "'", "''") + "'" }
$currentMsi = Join-Path $dir "Timesheet-$current-x64.msi"
$steps = @"
`$r = 'x'
`$p = Start-Process msiexec.exe -ArgumentList $(& $q "/x $product /qn /norestart /l*v `"$dir\uninstall.log`"") -Wait -PassThru
if (`$p.ExitCode -in 0, 3010) {
  `$p = Start-Process msiexec.exe -ArgumentList $(& $q "/i `"$($older.File)`" /qn /norestart $($props -join ' ') /l*v `"$dir\revert.log`"") -Wait -PassThru
  `$r = "`$(`$p.ExitCode)"
  if (`$p.ExitCode -notin 0, 3010 -and (Test-Path -LiteralPath $(& $q $currentMsi))) {
    Start-Process msiexec.exe -ArgumentList $(& $q "/i `"$currentMsi`" /qn /norestart $($props -join ' ')") -Wait | Out-Null
    `$r = "back:`$r"
  }
} else { `$r = "kept:`$(`$p.ExitCode)" }
Set-Content -LiteralPath $(& $q $result) -Value `$r
"@
Remove-Item -LiteralPath $result -ErrorAction SilentlyContinue
if ($perUser) { & ([scriptblock]::Create($steps)) }
else {
  $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($steps))
  try { Start-Process powershell.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $encoded }
  catch { Say 'Going back was cancelled: nothing was changed.' 48 | Out-Null; Remove-Item -LiteralPath (Join-Path $dir 'skip-version.txt'); exit 1 }
}
$r = (Get-Content -LiteralPath $result -ErrorAction SilentlyContinue) -join ''

$reg = Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue
$exe = $(if ($reg.InstallDir) { Join-Path $reg.InstallDir 'Timesheet.exe' })
# Timesheet first, then the message: it may wait a long time for its OK.
if ($exe -and (Test-Path -LiteralPath $exe)) {
  if ($r -in '0', '3010') { Start-Process -FilePath $exe -ArgumentList "--update-result=$r --reverted-from=$current" }
  else { Start-Process -FilePath $exe }
}
if ($r -match '^kept:') {
  Remove-Item -LiteralPath (Join-Path $dir 'skip-version.txt') -ErrorAction SilentlyContinue
  Say "Timesheet $current could not be removed (error $($r.Substring(5))): nothing was changed. Details: $dir\uninstall.log" 48 | Out-Null
} elseif ($r -match '^back:') {
  Remove-Item -LiteralPath (Join-Path $dir 'skip-version.txt') -ErrorAction SilentlyContinue
  Say "Timesheet $($older.Version) could not be installed (error $($r.Substring(5))), so Timesheet $current was put back. Details: $dir\revert.log" 48 | Out-Null
} elseif ($r -notin '0', '3010') {
  Say "Timesheet $($older.Version) could not be installed (error $r). Install it again from $($older.File). Details: $dir\revert.log" 16 | Out-Null
  exit 1
} elseif ($Auto) {
  Say "Timesheet $current didn't start after its update, so Timesheet went back to $($older.Version). Automatic updates skip $current." 64 | Out-Null
}
