import { contextBridge, ipcRenderer, webFrame } from 'electron';

interface UpdateProgressPayload {
  percent: number;
  stage: 'downloading' | 'installing';
}

contextBridge.exposeInMainWorld('cardiumDesktop', {
  isDesktop: true,
  platform: process.platform,
  setZoomFactor: (factor: number) => {
    if (Number.isFinite(factor) && factor >= 0.5 && factor <= 3) {
      webFrame.setZoomFactor(factor);
    }
  },
  installUpdate: (assets: unknown) => ipcRenderer.invoke('cardium:install-update', assets),
  onUpdateProgress: (cb: (info: UpdateProgressPayload) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: UpdateProgressPayload) => cb(data);
    ipcRenderer.on('cardium:update-progress', listener);
    return () => ipcRenderer.removeListener('cardium:update-progress', listener);
  },
});
