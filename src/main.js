'use strict';

const { app, BrowserWindow, ipcMain, Menu } = require('electron');
const path = require('path');
const fs = require('fs');

/*
 * Dev helpers (used by scripts/capture.js, never needed by normal users):
 *   MEDTRACKER_USER_DATA   folder to use instead of the real app data folder
 *   MEDTRACKER_CAPTURE     PNG file to save after the window loads, then quit
 *   MEDTRACKER_CAPTURE_JS  JS file to run in the page before that screenshot
 */
if (process.env.MEDTRACKER_USER_DATA) {
  const dir = path.resolve(process.env.MEDTRACKER_USER_DATA);
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}

const APP_NAME = 'Medication Tracker';
let mainWindow = null;

function dataFilePath() {
  return path.join(app.getPath('userData'), 'medication-data.json');
}

function emptyData() {
  return { version: 1, patients: [] };
}

// The whole data set is one small JSON file in the user's app data folder.
function readData() {
  const file = dataFilePath();
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && Array.isArray(parsed.patients)) return parsed;
    throw new Error('Unexpected data shape');
  } catch (err) {
    if (err.code !== 'ENOENT') {
      // Keep a copy of a damaged file so its contents are never silently lost.
      try {
        fs.copyFileSync(file, file + '.broken-' + Date.now());
      } catch (_) {
        /* nothing more we can do */
      }
    }
    return emptyData();
  }
}

function writeData(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.patients)) {
    throw new Error('Invalid data');
  }
  const file = dataFilePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, patients: data.patients }, null, 2), 'utf8');
  fs.renameSync(tmp, file);
  return true;
}

function buildMenu() {
  const template = [
    {
      label: 'File',
      submenu: [{ role: 'quit', label: 'Exit' }]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'build', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1024,
    minHeight: 660,
    title: APP_NAME,
    backgroundColor: '#f1f4f9',
    show: false,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => mainWindow.show());

  // The app never opens web pages or new windows.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());

  mainWindow.webContents.once('did-finish-load', () => {
    maybeCapture(mainWindow);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Screenshot helper for automated checks on machines without a visible desktop.
async function maybeCapture(win) {
  const out = process.env.MEDTRACKER_CAPTURE;
  if (!out) return;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  try {
    await sleep(1200);
    if (process.env.MEDTRACKER_CAPTURE_SIZE) {
      const m = /^(\d+)x(\d+)$/.exec(process.env.MEDTRACKER_CAPTURE_SIZE);
      if (m) {
        win.setContentSize(Number(m[1]), Number(m[2]));
        await sleep(600);
      }
    }
    if (process.env.MEDTRACKER_CAPTURE_JS) {
      const code = fs.readFileSync(process.env.MEDTRACKER_CAPTURE_JS, 'utf8');
      await win.webContents.executeJavaScript(code, true);
      await sleep(900);
    }
    const image = await win.webContents.capturePage();
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, image.toPNG());
    console.log('CAPTURE_OK ' + out);
  } catch (err) {
    console.error('CAPTURE_FAILED', err);
  } finally {
    app.quit();
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    ipcMain.handle('data:load', () => readData());
    ipcMain.handle('data:save', (_event, data) => writeData(data));
    ipcMain.handle('app:info', () => ({
      version: app.getVersion(),
      dataPath: dataFilePath()
    }));

    buildMenu();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
