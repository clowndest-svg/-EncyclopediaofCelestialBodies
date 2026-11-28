const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cosmicDesktop', {
  isDesktop: true,
  readGuest: key => ipcRenderer.sendSync('desktop:read-guest', key),
  writeGuest: (key, json) => ipcRenderer.sendSync('desktop:write-guest', key, json),
  toggleFullscreen: () => ipcRenderer.invoke('desktop:toggle-fullscreen'),
  isFullscreen: () => ipcRenderer.invoke('desktop:is-fullscreen'),
  quit: () => ipcRenderer.invoke('desktop:quit')
});
