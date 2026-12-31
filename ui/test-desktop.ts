/**
 * For tests: the desktop app's side of an export, whose handlers are not the
 * dashboard's routes. The test file puts the mock in place itself:
 * `vi.mock('electron', async () => (await import('./test-desktop.js')).electron)`.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { act } from 'react';
import { vi } from 'vitest';
import type { AuditsDatabase as Database } from '../src/storage/audits-db/index.js';
import { click, control, until, exported } from './test-app.js';

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;
const handlers = new Map<string, Handler>();
const file = { path: '', offered: '' };
/** Its dialog answers with one file, whatever name it is offered */
export const electron = {
  ipcMain: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) },
  dialog: { showSaveDialog: async ({ defaultPath }: { defaultPath: string }) => ((file.offered = defaultPath), { canceled: false, filePath: file.path }) },
  app: { getPath: () => tmpdir() },
};

/** The file the desktop app writes, from what its screen asks for */
export async function saved(label: string, db: Database, format = 'CSV'): Promise<string> {
  const { AuditsDatabase } = await import('../src/storage/audits-db/index.js');
  const { registerSiteViewHandlers } = await import('../electron/main/site-views-bridge.js');
  const { registerPageHandlers } = await import('../electron/main/pages-bridge.js');
  const { IPC_CHANNELS } = await import('../electron/shared/ipc-types.js');
  const dir = mkdtempSync(join(tmpdir(), 'seomator-export-'));
  file.path = join(dir, 'export.csv');
  const instance = vi.spyOn(AuditsDatabase, 'getInstance').mockReturnValue(db);
  registerSiteViewHandlers();
  registerPageHandlers();
  await click(await until(() => control(label)));
  // What crosses to the main process is copied, not shared
  let written: Promise<unknown> = Promise.resolve();
  const through = (channel: string) => (...args: unknown[]) => (written = handlers.get(channel)!({}, ...structuredClone(args)));
  window.electronAPI = {
    // The menu beside the screen reads, too
    listAudits: async () => [], getMenuCounts: async () => null,
    exportHistory: through(IPC_CHANNELS.DB_EXPORT_HISTORY), exportFolders: through(IPC_CHANNELS.DB_EXPORT_FOLDERS),
    exportDuplicates: through(IPC_CHANNELS.DB_EXPORT_DUPLICATES), exportLinks: through(IPC_CHANNELS.DB_EXPORT_LINKS),
    exportFiles: through(IPC_CHANNELS.DB_EXPORT_FILES),
    exportAllLinks: through(IPC_CHANNELS.DB_EXPORT_ALL_LINKS),
  } as never;
  try {
    const item = [...document.querySelectorAll<HTMLButtonElement>('[role=menuitem]')].find((one) => one.dataset.label === format)!;
    if (item.disabled) throw new Error(`${label}: there is nothing to export`);
    await click(item);
    await act(async () => void (await written));
    return readFileSync(file.path, 'utf8');
  } finally {
    delete window.electronAPI;
    instance.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  }
}
/** The name the last file was offered under */
export const offered = () => basename(file.offered);

/** Both ways a list is saved: the browser's download and the desktop app's file */
export const surfaces = (db: Database): Array<[string, (label: string, format?: string) => Promise<string>]> => [
  ['the browser', exported],
  ['the desktop app', (label, format) => saved(label, db, format)],
];
