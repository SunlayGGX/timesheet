# Timesheet

**[Download for Windows (v0.0.1)](https://sunlayggx.github.io/timesheet/)**

Desktop app for weekly timesheets. You pick a role on each PC the first time the app opens.

- **Employer** – hosts the database (`database.json` in the app data folder). Add employees with their weekly contract hours, send each one their connection code, then review weeks: **Approve** or **Return…** with a comment.
- **Employee** – pastes the connection code, then logs hours per day (one line per task, with a justification) or uses the timer. Hours debt is shown in the header. When the week is done, **Submit timesheet**. Approvals and returned weeks show up in the app and as a Windows notification.

## Install
Run `Timesheet-<version>-x64.msi`. The wizard asks for the setup type (**Employer** or **Employee**), the install folder and whether to add a desktop shortcut; for Employer it can also add a Windows Firewall rule so employees can connect. A Start menu shortcut is always created (Windows needs it for the app's notifications).

Uninstall from **Settings › Apps** or **Programs and Features**. Uninstalling keeps your data (`%APPDATA%\Timesheet`, including the employer's `database.json`), so reinstalling picks up where you left off. Installing a newer version replaces the old one and keeps your earlier choices.

Silent install (IT deployment):
```
msiexec /i Timesheet-0.0.1-x64.msi /qn ROLE=employer
msiexec /i Timesheet-0.0.1-x64.msi /qn ROLE=employee INSTALLFOLDER="D:\Apps\Timesheet\" DESKTOP_SHORTCUT=""
```
`FIREWALL_RULE=""` skips the firewall rule.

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
The employer's app listens on port 4780 (Settings to change it). Allow it on **private networks** when Windows Firewall asks.
Employees on the same network connect directly. Remote employees need a VPN such as Tailscale. Do not open the port to the internet: the traffic is plain HTTP.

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
