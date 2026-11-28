import type { ReleaseAsset } from '@cardium/shared';

export interface DesktopUpdateProgress {
  percent: number;
  stage: 'downloading' | 'installing';
}

export interface CardiumDesktopBridge {
  isDesktop: boolean;
  platform: string;
  setZoomFactor?: (factor: number) => void;
  installUpdate?: (assets: ReleaseAsset[]) => Promise<{ ok: boolean; error?: string; revealedPath?: string }>;
  onUpdateProgress?: (cb: (info: DesktopUpdateProgress) => void) => () => void;
}

declare global {
  interface Window {
    cardiumDesktop?: CardiumDesktopBridge;
  }
}

export {};
