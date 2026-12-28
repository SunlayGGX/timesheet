# Timesheet

**[Download for Windows (v0.6.0)](https://sunlayggx.github.io/timesheet/)**

Desktop app for weekly timesheets. You pick a role on each PC the first time the app opens.

- **Employer** – hosts the database (`database.json`, in the database folder picked at setup; by default the app data folder, `%APPDATA%\Timesheet`). Opens on a **Home** page: timesheets and vacation requests to review, the employees, and the company rules. Each employee's weeks are on their own page (pick them at the top). Add employees with their contract (weekly hours, working days, start date, yearly vacation and illness hours), and schedule contract changes, send each one their connection code, then review submitted days: **Approve** or **Return…** with a comment. Sets the company rules (holiday calendar, given days, weekdays, vacation notice, hours debt limits), gives extra hours, and approves vacation requests.
- **Employee** – pastes the connection code, then logs hours per day (one line per task, with a justification) or uses the timer. Submits day by day or at the end of the week. Fills days with illness leave or free hours, requests vacation, and sees the leave left. Approvals, returns and vacation answers show up in the app and as a Windows notification.

## Install
Run `Timesheet-<version>-x64.msi`. The wizard asks for:
- the setup type: **Employer** or **Employee**;
- who it is for: **Only for me** (installs in your user folder, no administrator rights; updates install with no Windows prompt) or **All users of this computer** (Program Files; Windows asks for administrator permission at install and at each update). The default is *All users*, in Program Files; it is also the only scope that can add the Windows Firewall rule an employer needs;
- the install folder (the app; **Change…** opens the Windows folder dialog, and a `Timesheet` folder is always made inside the folder picked), and whether to add a desktop shortcut; for an all-users Employer, the Windows Firewall rule;
- for an Employer, the **database folder**, which can be apart from the app folder (default: `%APPDATA%\Timesheet`). Pick a folder the employer's Windows account can write to (not Program Files). Changing it later (installer › **Change settings…**) moves the database and the server certificate there on the app's next start; the old files stay behind, renamed `*.moved-<time>`.

A Start menu shortcut is always created (Windows needs it for the app's notifications).

Uninstall from **Settings › Apps** or **Programs and Features**. Uninstalling keeps your data (`%APPDATA%\Timesheet`, and the employer's database folder) and the saved installers (`%LOCALAPPDATA%\Timesheet\Backups`), so reinstalling picks up where you left off. To remove everything instead, choose **Modify** for Timesheet in Settings › Apps, then **Remove everything** (timesheets, settings, the employer database and certificate, the saved installers; exported files stay), or run `msiexec /x Timesheet-x.y.z-x64.msi PURGE=1`. Running a newer installer over an installed version shows a single **Update** page: the setup type, scope, folders, shortcuts and firewall choice are kept (**Change settings…** opens the wizard; the scope stays, since changing it would leave the old copy installed).

Silent install (IT deployment). A silent install is for all users (run it elevated); `MSIINSTALLPERUSER=1` installs only for the current user, with no administrator rights. Updating a per-user copy silently also needs `MSIINSTALLPERUSER=1`:
```
msiexec /i Timesheet-0.6.0-x64.msi /qn ROLE=employer
msiexec /i Timesheet-0.6.0-x64.msi /qn ROLE=employee MSIINSTALLPERUSER=1 DESKTOP_SHORTCUT=""
```
`INSTALLFOLDER="D:\Apps\Timesheet\"` picks the app folder; `DATAFOLDER="D:\TimesheetData\"` the employer's database folder (left out: each Windows user's `%APPDATA%\Timesheet`); `FIREWALL_RULE=""` skips the firewall rule (all-users employer only). An update always keeps the scope of the installed copy.

## This week
The week summary shows the hours left to complete the week and, during the week, whether the employee is ahead or behind schedule: the weekly hours are spread evenly over the employee's working days (set by the employer, 1 to 7, counted from Monday; 5 = Monday to Friday), and the target runs to the end of today.

## Updates
Settings › Updates › **Check for updates** compares the installed version with the latest GitHub release.
- **Usual case:** **Install update** downloads the installer, checks it against the release's `latest.json` (SHA-256), and installs it with no wizard. Installed only for you, there is no Windows prompt at all; installed for all users, Windows asks for permission once. Timesheet then closes, updates and reopens, and says how it went. Declining the permission prompt changes nothing.
- **An update that adds setup options:** the app warns that it won't be a silent restart and lists the options added since the installed version, every skipped version included. The installer opens on those options only; all earlier choices are kept. Cancelling it at any point leaves the installed version as it was.
- Releases before 0.2.1 have no `latest.json`: the app only offers their download link.
- **Automatic updates** (Settings › Updates, on by default): checked a minute after start and every 4 hours. Installed only for you, a silent update downloads quietly and installs at a quiet moment: when Timesheet is in the background and the computer has been idle for 15 minutes (it comes back in the background, a running timer goes on), or when you quit. Installed for all users, or with new setup options, you only get a notice.
- **Going back:** the installers of the current version and the 2 before it are kept in `%LOCALAPPDATA%\Timesheet\Backups` (when none is saved yet, the app downloads the previous release's from GitHub), with a copy of the data from before each update. Settings › Updates › **Go back to version x.y.z…**, or the Start menu's **Timesheet - go back to the previous version** (which works even when Timesheet doesn't start), uninstalls the current version and reinstalls the previous one with the same setup choices. Timesheets and settings are kept. Automatic updates then skip the version left, until a newer one comes out. If an updated version doesn't start at all, the updater goes back by itself and says so.

For maintainers: setup options are listed in `package.json` › `installerSettings`, each with the settings version that introduced it (`since`). Adding an option means a new `since`, its control on the installer's NewSettingsDlg page (shown when the installed settings version is lower) and on the fresh-install pages. An option with `"role": "employer"` is asked of the employer only: an employee's update stays silent. `npm run dist` writes `dist/latest.json`; upload it to the release next to the MSI.

## Submitting day by day
**Submit through <day>** sends every open day up to the last one with hours (today at the latest; the whole week once it is over). Later days stay open and go with the next submission, so an employee can submit each evening. Each submitted day is rounded to the nearest 15 minutes (the difference goes on the day's last work line); days left open are rounded the same way once they are over. The employer approves the submitted days, or returns them with a comment; approved days are locked. A day can't hold more than 24 h, holidays and leave included.

## Contracts
Each employee keeps every contract they had. **Home › Employees › Edit › Change contract…** adds a new contract from a date (weekly hours, working days, yearly vacation and illness hours): the current one ends the day before. The change can be in the future (it shows as *Upcoming*) or in the past (those days are recalculated, approved ones included). A change can be removed; the first contract can't.
Each day uses the contract in force that day: hours due and working days (a week where the contract changes owes part of each), the hours a holiday or a vacation day fills, the hours debt. Yearly vacation and illness hours are prorated: each contract counts for the share of the contract year it covers. The employee sees their contracts under **Contract and vacation requests**, at the end of the leave line under the week's hours.
The contract fields of the Edit dialog correct the contract in force today for its whole period, for typos rather than changes.

## Hours debt
Counts every day from the first contract start (days before it never count): whole weeks once they are over, and the submitted days of the current week. Each working day is due its share of the weekly contract in force that day; every line counts as worked, holidays and leave included.
Green = ahead (negative), orange = owes less than one week of contract hours, red = owes more than one week.
The employer can set a **warning** and a **hard** limit (company rules, in hours; empty = off) and exempt an employee in their profile. Past a limit, both sides see a banner and a toast; past the hard limit, a Windows notification too, once a day.

## Holidays and leave
- **Holidays**: the employer picks the country, state and region (offline calendars from [date-holidays](https://github.com/commenthol/date-holidays), data CC BY-SA 4.0). Public holidays always count; the other ones (optional, bank, observances) count when ticked. **Given days** are one-time days the employer adds. Both fill each working day with its share of the contract, shown with a "Holiday" or "Given day" tag; the employee can still add hours.
- **Vacation** and **illness leave**: yearly hours from the contract, reset on the anniversary of the first contract start (prorated when the contract changes during the year). **Free hours** come only from the employer's **Give hours…** (Home › Employees: one, several or all employees, any bucket, optional expiry).
- Right-click a day: **Fill with illness leave** / **Fill with free hours** completes the day to its contract share, within what is left. Illness leave, free hours and vacation are only for the company's weekdays (Monday to Friday unless the employer changes them in the company rules); hours can still be logged on the other days. **Request vacation for this day/week…** needs the company's notice (default 14 days), so it only shows on days far enough ahead; the employer approves or refuses it in **To review**, and approval fills each working day of the range (holidays skipped) with vacation hours. **Contract and vacation requests** (leave line under the week's hours) lists the requests, cancels pending ones and sends new ones.
- The employee is reminded once a day when the vacation left must be requested now to be taken before the reset.

## Goals
The week's goals show above the week; day goals show when hovering a day (a flag marks days with some). Employer and employee each keep their own list: the employee can't change the employer's. Edit the week's from the bar, a day's from the day's right-click menu.
- One field per goal: **Add a goal** (or Enter) adds one, the bin removes one.
- The week's dialog shows the previous week's goals, both sides', read-only; **Carry over** copies one into your list.
- Only the current week and later ones can be changed. Goals changed offline and sent once their week is over are refused, and the employee is told.

## Weeks not submitted, and timers (employer)
- **Home** shows how many past weeks each employee has not submitted; so does the employee's page. Click it for the list, click a week to open it. The current week and later ones never count, nor a week whose only open days have no hours due or logged.
- Right-click a week in that list: **Ask to submit**. If the employee's Timesheet is on (in the background too), a Windows dialog there shows the week and its hours, with **Submit**, **Check first** (opens that week) and **Not Yet**. Not connected: the item is disabled; nothing is kept for later.
- Each employee shows **Timer on**, **Timer paused**, **No timer** or **Not connected**, live; **Timer on now** on Home lists those with a timer running. Only that state is sent, not the timer's task or time, and no history is kept.
- Both need Timesheet 0.6.0 on the employee's side too.

## Typing hours
`7.5`, `7,5`, `7:30`, `7h30`, `7h`, `45m`.
- **Enter** / **Tab**: hours → justification → hours of the next line of the same day (Shift goes back). **Alt+Enter**: new line inside a justification.
- **↓** / **↑**: the blank line of the next / previous day, across weeks.
- **Delete** at the end of a field (nothing after the caret): erases the line. Right-click a line: **Copy line**, **Paste line**, **Erase line**.
- **Ctrl+Z** / **Ctrl+Y**: undo / redo. Submissions can't be undone, only recalled.
- **Alt+←** / **Alt+→**: change week. Away from the current week, **This week** (next to the dates) brings you back.
- **Space** (when not typing in a field): pause / resume the timer. A paused timer stops counting; the paused time is not logged.
- **Start timer** adds its line to today right away; on stop the line gets the time (stopped within a minute, the line goes away). Right-click a line of today: **Resume timer on this task** starts the timer from that line's time; on stop the line gets the new total. While the timer counts a line, its time is locked, highlighted and updated live; its justification stays editable. Only one timer at a time: stop the current one first.
- Undo / redo skip everything the timer does (its line, its time, the justification typed on it while it counts). To take a timer line back, erase it.
- Every shortcut above (except Enter, Tab and the arrows), plus Cut / Copy / Paste, can be changed or removed in **Settings → Keyboard shortcuts**. Each action takes one combination; giving it to another action takes it from the first. A key without Ctrl or Alt does nothing while typing in a field.
- Closing the window asks: **Keep running in the background** or **Quit**. In the background Timesheet waits in the notification area, by the clock (the timer keeps counting, the employer's server keeps answering); click its icon, or start Timesheet again, to bring it back. Its icon's menu also has **Quit**. Quitting stops a running timer and records its time first.

## Offline and sync
- The employee app always works from its local copy (`local.json`). Every action — typing a line, the timer, submit, recall — is saved there first.
- On start it opens one connection to the employer. The first message is the full pull; after that the employer **pushes** fresh data to every connected employee whenever anything changes (approval, contract change, new code). No polling.
- Local changes not yet sent are queued per week and pushed as soon as the employer is reachable. A push from the employer overwrites the local copy, except weeks with queued changes, which are sent first.
- If the employer approved a day before a queued change to it arrived, the employer's copy wins and the employee is told.

## Backup and moving to another PC
Settings › Database › **Export backup…** writes one encrypted file (AES-256-GCM: any change to it is detected) with the whole employer database and the server certificate. The key is random, shown once, and stored nowhere: without it the file can't be opened. **Import backup…** on the other PC (same or later Timesheet version) asks for the key and replaces its database; the replaced one stays on disk next to it.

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
- `<employee>_<YYYY-Www>.json` – `schema: "timesheet/v1"`, employee, week, `approvedThrough`, contract/total/shortfall hours of the approved days, `entries[]` (`date`, `hours`, `minutes`, `justification`, `type`: `work`, `holiday`, `given`, `vacation`, `illness` or `free`)
- `<employee>_<YYYY-Www>.csv` – one row per line: `employee,date,hours,minutes,justification,week_start,iso_week,status,type` (UTF-8, dot decimals)

The file is rewritten at each approval of the week, with every day approved so far.

## Develop / build
```
npm install
npm start          # run
npm test           # logic + server tests
npm run dist       # dist/Timesheet-<version>-x64.msi (needs the .NET SDK 8+ for WiX)
```
The MSI is defined in `installer/Timesheet.wxs`. WiX 5 is pinned in `dotnet-tools.json` and fetched automatically; it is MS-RL licensed (WiX 6 and later need an Open Source Maintenance Fee agreement).
Set `TIMESHEET_DATA_DIR` to run a second instance with separate data (for example, an employer and an employee on one PC).
