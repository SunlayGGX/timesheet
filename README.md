# Timesheet

**[Download for Windows (v0.0.4)](https://sunlayggx.github.io/timesheet/)**

Desktop app for weekly timesheets. You pick a role on each PC the first time the app opens.

- **Employer** – hosts the database (`database.json` in the app data folder). Add employees with their weekly contract hours, send each one their connection code, then review weeks: **Approve** or **Return…** with a comment.
- **Employee** – pastes the connection code, then logs hours per day (one line per task, with a justification) or uses the timer. Hours debt is shown in the header. When the week is done, **Submit timesheet**. Approvals and returned weeks show up in the app and as a Windows notification.

## Install
Run `Timesheet-<version>-x64.msi`. The wizard asks for the setup type (**Employer** or **Employee**), the install folder and whether to add a desktop shortcut; for Employer it can also add a Windows Firewall rule so employees can connect. A Start menu shortcut is always created (Windows needs it for the app's notifications).

Uninstall from **Settings › Apps** or **Programs and Features**. Uninstalling keeps your data (`%APPDATA%\Timesheet`, including the employer's `database.json`), so reinstalling picks up where you left off. Installing a newer version replaces the old one and keeps your earlier choices.

Silent install (IT deployment):
```
msiexec /i Timesheet-0.0.4-x64.msi /qn ROLE=employer
msiexec /i Timesheet-0.0.4-x64.msi /qn ROLE=employee INSTALLFOLDER="D:\Apps\Timesheet\" DESKTOP_SHORTCUT=""
```
`FIREWALL_RULE=""` skips the firewall rule.

## This week
The week summary shows the hours left to complete the week and, during the week, whether the employee is ahead or behind schedule: the weekly hours are spread evenly over the employee's working days (set by the employer, 1 to 7, counted from Monday; 5 = Monday to Friday), and the target runs to the end of today.

## Updates
Settings › Updates › **Check for updates** compares the installed version with the latest GitHub release and offers its installer. Installing it upgrades in place and keeps your data and setup choices.

## Hours debt
Each week that has ended, or was submitted early, adds `contract hours − hours worked`. Counting starts at the employee's start week.
Green = ahead (negative), orange = owes less than one week of contract hours, red = owes more than one week.

## Typing hours
`7.5`, `7,5`, `7:30`, `7h30`, `7h`, `45m`. Enter / ↑ / ↓ move between rows. Alt+← / Alt+→ change week.

## Offline and sync
- The employee app always works from its local copy (`local.json`). Every action — typing a line, the timer, submit, recall — is saved there first.
- On start it opens one connection to the employer. The first message is the full pull; after that the employer **pushes** fresh data to every connected employee whenever anything changes (approval, contract change, new code). No polling.
- Local changes not yet sent are queued per week and pushed as soon as the employer is reachable. A push from the employer overwrites the local copy, except weeks with queued changes, which are sent first.
- If the employer approved a week before a queued change to it arrived, the employer's copy wins and the employee is told.

## Appearance
Settings → Appearance: System (follows Windows), Light or Dark.

## Network
The employer's app listens on port 4780 on every network adapter (Settings to change the port). The installer adds the Windows Firewall rule for it.
The connection code uses the **computer name** by default, so it keeps working when the employer's PC changes network (VPN on or off, another Wi-Fi). In Settings › Server you can instead pick a network adapter (its current IPv4 or IPv6 address goes in the code) or type a custom address. Changing it means sending new codes.
Traffic is encrypted (HTTPS). The employer's app makes its own certificate on first start (`certificate.json` in its data folder) and each connection code carries that certificate's fingerprint: `https://OFFICE-PC:4780#<token>.<fingerprint>`. The employee's app checks the fingerprint before sending anything, so the code only works with that employer's Timesheet. Deleting `certificate.json` makes a new certificate, and every employee then needs a new code. Codes from 0.0.3 and older (`http://…`) stop working: copy each employee's code again from 0.0.4.
Employees on the same network connect directly. Remote employees should use a VPN such as Tailscale rather than an open port on the internet.
If an employee sees "… doesn't answer", Windows Firewall on the employer's PC is blocking Timesheet, typically a Block rule Windows saved when its "allow access" prompt was cancelled. Installing 0.0.3 or later as Employer, with the firewall option ticked, deletes Timesheet's old inbound rules and adds a fresh one.

## Plugging into other software
Each approved week is written to the export folder (default `Documents\Timesheets`, set in Settings) as:
- `<employee>_<YYYY-Www>.json` – `schema: "timesheet/v1"`, employee, week, contract/total/shortfall hours, `entries[]` (`date`, `hours`, `minutes`, `justification`)
- `<employee>_<YYYY-Www>.csv` – one row per line: `employee,date,hours,minutes,justification,week_start,iso_week,status` (UTF-8, dot decimals)

## Develop / build
```
npm install
npm start          # run
npm test           # logic + server tests
npm run dist       # dist/Timesheet-<version>-x64.msi (needs the .NET SDK 8+ for WiX)
```
The MSI is defined in `installer/Timesheet.wxs`. WiX 5 is pinned in `dotnet-tools.json` and fetched automatically; it is MS-RL licensed (WiX 6 and later need an Open Source Maintenance Fee agreement).
Set `TIMESHEET_DATA_DIR` to run a second instance with separate data (for example, an employer and an employee on one PC).
