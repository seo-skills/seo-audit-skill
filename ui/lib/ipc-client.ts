/**
 * Typed wrapper around window.electronAPI exposed by the preload script.
 * Returns null when running outside Electron (e.g., plain browser on Vite dev server).
 */

import type { ElectronAPI } from '../../electron/preload/index.js';

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export function getAPI(): ElectronAPI | null {
  // No window where a component is drawn to text
  return typeof window === 'undefined' ? null : (window.electronAPI ?? null);
}
