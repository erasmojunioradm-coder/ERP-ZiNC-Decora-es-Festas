import {contextBridge, ipcRenderer} from 'electron';

contextBridge.exposeInMainWorld('zincDesktop', {
  isElectron: true,
  platform: process.platform,
  getConfig: () => ipcRenderer.invoke('zinc:get-config'),
  setServerMode: () => ipcRenderer.invoke('zinc:set-server-mode'),
  testClientConnection: (address: string) =>
    ipcRenderer.invoke('zinc:test-client-connection', address),
  setClientMode: (address: string) => ipcRenderer.invoke('zinc:set-client-mode', address),
  resetMode: () => ipcRenderer.invoke('zinc:reset-mode'),
});
