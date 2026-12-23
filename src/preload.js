'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// Small, fixed bridge: the page can only load, save and ask for the data file path.
contextBridge.exposeInMainWorld('medTracker', {
  loadData: () => ipcRenderer.invoke('data:load'),
  saveData: (data) => ipcRenderer.invoke('data:save', data),
  appInfo: () => ipcRenderer.invoke('app:info')
});
