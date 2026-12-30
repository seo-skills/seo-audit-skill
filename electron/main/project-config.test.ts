/** The app remembers the seomator.toml that was chosen, and says when it is gone. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fake = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: any[]) => unknown>(),
  open: vi.fn(),
  userData: '',
}));
vi.mock('electron', () => ({
  app: { getPath: () => fake.userData },
  ipcMain: { handle: (channel: string, handler: (event: unknown, ...args: any[]) => unknown) => fake.handlers.set(channel, handler) },
  dialog: { showOpenDialog: fake.open },
}));

import { IPC_CHANNELS } from '../shared/ipc-types.js';
import { chosenConfigFile, registerProjectHandlers } from './project-config.js';

const call = async (channel: string) => (await fake.handlers.get(channel)!({})) as any;
let file: string;
beforeAll(() => {
  fake.userData = mkdtempSync(join(tmpdir(), 'seomator-app-'));
  file = join(fake.userData, 'seomator.toml');
  vi.stubEnv('SEOMATOR_HOME', fake.userData);
  registerProjectHandlers();
});
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(fake.userData, { recursive: true, force: true });
});

it('reads the chosen file until it is put away', async () => {
  expect(chosenConfigFile()).toBeUndefined();
  fake.open.mockResolvedValueOnce({ canceled: true, filePaths: [] });
  expect(await call(IPC_CHANNELS.PROJECT_CHOOSE)).toBe(false);
  expect(chosenConfigFile()).toBeUndefined();

  writeFileSync(file, '[external_links]\nenabled = false\n');
  fake.open.mockResolvedValueOnce({ canceled: false, filePaths: [file] });
  expect(await call(IPC_CHANNELS.PROJECT_CHOOSE)).toBe(true);
  expect(chosenConfigFile()).toBe(file);
  expect(await call(IPC_CHANNELS.PROJECT_SETTINGS)).toMatchObject({ settings: ['external_links.enabled'], problem: null });

  rmSync(file);
  expect(await call(IPC_CHANNELS.PROJECT_SETTINGS)).toMatchObject({ settings: [], problem: expect.stringContaining('Config file not found') });
  await call(IPC_CHANNELS.PROJECT_CLEAR);
  expect(await call(IPC_CHANNELS.PROJECT_SETTINGS)).toMatchObject({ file: null, problem: null });
});
