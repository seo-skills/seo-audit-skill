/** The desktop app writes a finished run to a file whether or not it was stored. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fake = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: any[]) => unknown>(),
  save: vi.fn(),
}));
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: (event: unknown, ...args: any[]) => unknown) => fake.handlers.set(channel, handler) },
  dialog: { showSaveDialog: fake.save },
  BrowserWindow: class {},
  session: {},
}));

import { makeAuditResult } from '@core/storage/audits-db/test-fixtures.js';
import { IPC_CHANNELS } from '../shared/ipc-types.js';
import { getAuditSession, registerAuditHandlers } from './audit-bridge.js';

const result = makeAuditResult('https://desktop.test/', { core: { 'core-title-present': [{ pageUrl: 'https://desktop.test/', status: 'fail' }] } });
const exportRun = async (runId: string, format: string) => fake.handlers.get(IPC_CHANNELS.AUDIT_EXPORT)!({}, runId, format);
let home: string;

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'seomator-export-'));
  registerAuditHandlers(() => null);
  vi.spyOn(getAuditSession(), 'getResult').mockImplementation((runId) => (runId === 'r1' ? ({ runId, result } as any) : null));
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

describe('exporting a run held in memory', () => {
  it('asks where to put it and writes the report', async () => {
    const filePath = join(home, 'r.html');
    fake.save.mockResolvedValueOnce({ canceled: false, filePath });
    expect(await exportRun('r1', 'html')).toBe(filePath);
    expect(fake.save).toHaveBeenCalledWith({ defaultPath: 'seo-report-r1.html' });
    expect(readFileSync(filePath, 'utf8')).toContain('desktop.test');

    const json = join(home, 'r.json');
    fake.save.mockResolvedValueOnce({ canceled: false, filePath: json });
    await exportRun('r1', 'json');
    expect(JSON.parse(readFileSync(json, 'utf8')).url).toBe('https://desktop.test/');
  });

  it('writes nothing when cancelled, and says so when the result is gone', async () => {
    fake.save.mockResolvedValueOnce({ canceled: true, filePath: '' });
    expect(await exportRun('r1', 'html')).toBeNull();
    await expect(exportRun('r0', 'html')).rejects.toThrow('no longer holds this result');
  });
});
