import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('konturDesktop', {
  isElectron: true,
  getInfo: () => ipcRenderer.invoke('kontur:get-info'),
  selectVaultFolder: () => ipcRenderer.invoke('kontur:select-vault-folder'),
  openPath: (folderPath) => ipcRenderer.invoke('kontur:open-path', folderPath),
  setGlobalShortcut: (shortcut) => ipcRenderer.invoke('kontur:set-shortcut', shortcut),
  closeQuickCapture: (notifyMain) => ipcRenderer.invoke('kontur:close-quick-capture', notifyMain),
  onNoteCaptured: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('kontur:note-captured', handler);
    return () => ipcRenderer.removeListener('kontur:note-captured', handler);
  },
  onFocusQuickCapture: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('kontur:focus-quick-capture', handler);
    return () => ipcRenderer.removeListener('kontur:focus-quick-capture', handler);
  },
});
