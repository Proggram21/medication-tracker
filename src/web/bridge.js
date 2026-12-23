/*
 * Storage bridge for the web and Android builds.
 *
 * The Electron app gets window.medTracker from src/preload.js (a file on the
 * computer). The Android app runs the same page inside a WebView, so this
 * small bridge stores the same JSON data in the WebView's local storage on the
 * device instead. The page code does not need to know the difference.
 */
(function () {
  'use strict';

  if (window.medTracker) return;

  var KEY = 'medication-tracker-data';

  window.medTracker = {
    loadData: function () {
      try {
        var raw = window.localStorage.getItem(KEY);
        var parsed = raw ? JSON.parse(raw) : null;
        if (parsed && Array.isArray(parsed.patients)) return Promise.resolve(parsed);
      } catch (err) {
        /* damaged data: start empty, like the desktop app does */
      }
      return Promise.resolve({ version: 1, patients: [] });
    },
    saveData: function (data) {
      try {
        window.localStorage.setItem(KEY, JSON.stringify({ version: 1, patients: data.patients }));
        return Promise.resolve(true);
      } catch (err) {
        return Promise.reject(err);
      }
    },
    appInfo: function () {
      return Promise.resolve({ version: '1.0.0', dataPath: 'Saved on this device (app storage)' });
    }
  };
})();
