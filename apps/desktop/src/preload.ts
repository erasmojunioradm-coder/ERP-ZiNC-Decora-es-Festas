import {contextBridge, ipcRenderer} from 'electron';

contextBridge.exposeInMainWorld('zincDesktop', {
  isElectron: true,
  platform: process.platform,
  getConfig: () => ipcRenderer.invoke('zinc:get-config'),
  setServerMode: (options?: {localOnly?: boolean}) =>
    ipcRenderer.invoke('zinc:set-server-mode', options),
  testClientConnection: (address: string) =>
    ipcRenderer.invoke('zinc:test-client-connection', address),
  setClientMode: (address: string) => ipcRenderer.invoke('zinc:set-client-mode', address),
  resetMode: () => ipcRenderer.invoke('zinc:reset-mode'),
  getDiagnosticContext: () => ipcRenderer.invoke('zinc:get-diagnostic-context'),
  reportError: (payload: {message: string; stack?: string; route?: string}) =>
    ipcRenderer.invoke('zinc:report-error', payload),
});
