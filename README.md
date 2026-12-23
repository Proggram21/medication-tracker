# Medication Tracker

A Windows and Android app that tracks how many pills should be left in a patient's bottle and shows it on a month calendar. It runs offline. There are no accounts and no network calls. All data stays in one file on the computer, or in the app storage on the phone.

## What it does

- **Patients:** add, edit and remove patients. Each patient has a name and an optional note.
- **Medications:** several per patient. Each one has a name, the pills in a full bottle, the current bottle count with the date it was counted, a schedule and a low supply alert.
- **Schedules:** every day (with doses per day), certain days of the week, or every N days. Each dose has a pills-per-dose number.
- **Calendar:** pick a patient and a medication. Each day shows the pills left at the end of that day and the doses due. Amber days are low supply, red days are empty. Days in the past show what should have been taken. Days before the latest bottle count show the schedule but no bottle amounts.
- **Day details:** click a day to see the details and mark the dose as taken or missed. On a future day the button says "Skip this dose".
- **Summary:** pills left today, average pills per day, and the date the bottle runs out. A low supply banner appears when the alert threshold is reached.
- **New count:** the "New count" button records a new bottle count, keeps the old count in a history list, and recalculates forward from the count date.

How the numbers work:

- An unmarked day counts as taken. A day marked missed (or skipped) keeps its pills in the bottle.
- The run-out date is the first day at the end of which the bottle is empty, assuming future doses are taken as scheduled.
- Average per day is the pills used in the last 7 days. If the bottle was counted less than 7 days ago, it uses the first 7 days from the count date.
- The low supply alert can be set by days of supply left (default 5) or by a pill count.

## Put it on a Windows computer

The app is built with Electron and electron-builder. You can get a Windows installer without installing any build tools, using the included GitHub Actions workflow.

### Option A: build the Windows installer in the cloud (no tools needed)

1. Create a new, empty repository on GitHub and push this project to it:

   ```sh
   git remote add origin https://github.com/<your-name>/medication-tracker.git
   git push -u origin HEAD
   ```

2. On GitHub open the **Actions** tab, choose **Build Windows app**, and click **Run workflow**. Or push a tag to start the build and also get a Release:

   ```sh
   git tag v1.0.0
   git push origin v1.0.0
   ```

3. When the run turns green, open the **Releases** page and tap the `.exe` files directly. This is easier on a phone. You can also open the run page and download the artifact **Medication-Tracker-Windows**, which is a zip file.
4. You get two files:
   - `Medication-Tracker-Setup-1.0.0.exe` - the installer. It installs for the current user and adds a Start menu shortcut and a desktop shortcut.
   - `Medication-Tracker-Portable-1.0.0.exe` - a single file that runs without installing.
5. Windows SmartScreen may show a warning because the app is not code-signed yet. Click **More info**, then **Run anyway**.

### Android app (APK)

The same page also runs on an Android phone inside a small app wrapper (Capacitor). The workflow **Build Android app** makes a debug APK on GitHub Actions and attaches it to the same release page.

1. Start the **Build Android app** workflow from the **Actions** tab (a tag push also starts it).
2. On the **Releases** page tap `Medication-Tracker-Android-1.0.0.apk`.
3. On the Android phone open the file. Android asks you to allow installs from this source. Allow it, then install.

On the phone the app stores its data in the app's own storage on the device. To build an APK on a computer with Android Studio and the Android tools:

```sh
npm install
npm run build:web
npx cap add android
npx cap sync android
cd android && ./gradlew assembleDebug
```

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`. The phone layout uses the same page with a phone style sheet (narrow screens): the day details open as a sheet from the bottom of the screen.

### Option B: build it on a Windows PC

1. Install Node.js 22 LTS or newer from <https://nodejs.org>.
2. Open a terminal in this folder and run:

   ```bat
   npm install
   npm test
   npm run icon
   npm run dist:win
   ```

3. The installer and the portable app are written to the `dist` folder.

### Run from source (any OS)

```sh
npm install
npm run icon
npm start
```

## Where the data is stored

Everything is saved automatically to one file:

- Windows: `%APPDATA%\Medication Tracker\medication-data.json`
- Android: app storage on the phone (kept by the app; cleared if you uninstall the app)

The footer of the app shows the exact path on the computer. To make a backup, copy that file. To move the data to another computer, copy the file into the same folder there. If the file is ever damaged, the app keeps a copy named `medication-data.json.broken-<time>` and starts with an empty list.

## Tests

```sh
npm test
```

The 30 automated tests cover the calculation core in `src/core/calc.js`: daily, weekly and every-N-days schedules; missed doses and future skips; re-counts (forward-dated, same-day, back-dated, zero count); mixed schedules for one patient; both low supply thresholds; summary numbers; and date/month edge cases.

The interface was checked in the real Electron app on a headless Linux machine. The screenshots in `docs/` come from that run. `scripts/capture.js` seeds demo data into a throw-away folder, launches the app with Chromium's headless display and saves the screenshots. It also marks a past dose as missed to confirm that the numbers update. The phone layout was checked the same way at 390 x 844 pixels with the Android storage bridge.

## Project layout

```
src/main.js               Electron main process, data file read/write, menu
src/preload.js            Safe bridge between the window and the main process
src/core/calc.js          Calculation core (no DOM, no clock unless a date is passed)
src/renderer/index.html   Window layout and dialogs
src/renderer/styles.css   Styles (desktop, plus phone styles for Android)
src/renderer/app.js       Patients, medications, calendar, day panel, dialogs
src/web/bridge.js         Storage bridge for Android (local storage on the device)
tests/calc.test.js        Automated tests for the calculation core
scripts/make-icon.js      Draws build/icon.png without image tools
scripts/build-web.js      Builds www/ for the Android app (and any browser)
capacitor.config.json     App name, app ID and web folder for the Android app
.github/workflows/        Builds the Windows installer and the Android APK on GitHub Actions
```

## Limits to know about

- One mark per day per medication: marking a day as missed covers all doses of that medication on that day.
- Days before the latest bottle count show the schedule but not bottle amounts. Enter a count dated on or before a day to track it.
- The Windows builds are for 64-bit Windows and are not code-signed yet.
- The Android APK is a debug build (signed with a local debug key). It is fine to install on your own phone. A store release needs your own signing key.
- Data on Android stays in the app's storage on the phone. It is separate from the Windows data file.
