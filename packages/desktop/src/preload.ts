import { contextBridge } from 'electron';

contextBridge.exposeInMainWorld('cardiumDesktop', {
  isDesktop: true,
  platform: process.platform,
});
