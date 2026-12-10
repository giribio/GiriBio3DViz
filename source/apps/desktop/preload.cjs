const { contextBridge, ipcRenderer } = require('electron');

// Minimal, read-only bridge. The web app detects `window.vizuDesktop` to show
// desktop-only settings (GPU backend, blocklist override).
contextBridge.exposeInMainWorld('vizuDesktop', {
  isDesktop: true,
  gpuInfo: () => ipcRenderer.invoke('vizu:gpu-info'),
});
