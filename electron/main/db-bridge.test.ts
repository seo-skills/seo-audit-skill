/**
 * The desktop app's comparison handlers answer with exactly what the shared
 * queries return, so with what the CLI and the dashboard show. Electron itself
 * is replaced: only the handlers it is given matter here.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const handlers = vi.hoisted(() => new Map<string, (event: unknown, ...args: any[]) => unknown>());
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: (event: unknown, ...args: any[]) => unknown) => handlers.set(channel, handler) },
  dialog: {},
  app: { getPath: () => '', on: () => {} },
  BrowserWindow: class {},
  session: {},
}));

import { AuditsDatabase } from '@core/storage/audits-db/index.js';
import { makeAuditResult, saveLinkedAudit } from '@core/storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '@core/storage/save-audit.js';
import { compareChangedPages, compareChanges, comparePage, compareStored } from '@core/dashboard/comparison.js';
import { IPC_CHANNELS } from '../shared/ipc-types.js';
import { registerDbHandlers } from './db-bridge.js';
import { registerPageHandlers } from './pages-bridge.js';
import { listAuditLinks, listBrokenLinks } from '@core/dashboard/links.js';

const SITE = 'https://desktop.test/';
let home: string;
let previousHome: string | undefined;
let ids: string[];

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'seomator-ipc-'));
  previousHome = process.env['SEOMATOR_HOME'];
  process.env['SEOMATOR_HOME'] = home;
  const db = AuditsDatabase.getInstance();
  ids = (['fail', 'pass'] as const).map(
    (status) => saveAuditToDatabase(makeAuditResult(SITE, { core: { 'core-title-present': [{ pageUrl: SITE, status }, { pageUrl: `${SITE}a`, status: 'warn' }] } }), { db }).auditId
  );
  registerDbHandlers();
  registerPageHandlers();
});
afterAll(() => {
  AuditsDatabase.closeInstance();
  if (previousHome === undefined) delete process.env['SEOMATOR_HOME'];
  else process.env['SEOMATOR_HOME'] = previousHome;
  rmSync(home, { recursive: true, force: true });
});

/** What crosses to the renderer: a structured clone, as IPC makes */
const invoke = (channel: string, ...args: unknown[]) => structuredClone(handlers.get(channel)!({}, ...args));

describe('comparison over IPC', () => {
  it('answers with what the shared queries return', () => {
    const db = AuditsDatabase.getInstance();
    const [before, after] = ids as [string, string];
    const query = { ruleId: 'core-title-present', unchanged: true, limit: 50 };
    expect(invoke(IPC_CHANNELS.DB_COMPARE, after, before)).toEqual(compareStored(db, after, before));
    expect(invoke(IPC_CHANNELS.DB_COMPARE_CHANGES, after, before)).toEqual(compareChanges(db, after, before));
    expect(invoke(IPC_CHANNELS.DB_COMPARE_PAGES, after, before, query)).toEqual(compareChangedPages(db, after, before, query));
    expect(invoke(IPC_CHANNELS.DB_COMPARE_PAGE, after, before, SITE)).toEqual(comparePage(db, after, before, SITE));
    expect(compareChanges(db, after, before)!.issues[0]).toMatchObject({ resolved: 1, stayed: 1 });
  });

  it('answers null where there is nothing to compare', () => {
    expect(invoke(IPC_CHANNELS.DB_COMPARE_CHANGES, ids[0])).toBeNull();
    expect(invoke(IPC_CHANNELS.DB_COMPARE_PAGE, ids[1], ids[0], `${SITE}never`)).toBeNull();
  });
});

describe('links over IPC', () => {
  it('are what the shared queries return', () => {
    const db = AuditsDatabase.getInstance();
    const id = saveLinkedAudit(db, SITE);
    const query = { direction: 'out', check: 'broken' } as const;
    expect(invoke(IPC_CHANNELS.DB_LIST_LINKS, id, SITE, query)).toEqual(listAuditLinks(db, id, SITE, query));
    expect(invoke(IPC_CHANNELS.DB_LIST_LINKS, id, `${SITE}a`)).toMatchObject({ stored: true, total: 1, rows: [{ anchor: 'Second' }] });
    expect(invoke(IPC_CHANNELS.DB_BROKEN_LINKS, id)).toEqual(listBrokenLinks(db, id));
    expect(invoke(IPC_CHANNELS.DB_BROKEN_LINKS, id)).toMatchObject({ total: 1, rows: [{ pages: 2 }] });
    // Stored without its links, and an audit that does not exist
    expect(invoke(IPC_CHANNELS.DB_LIST_LINKS, ids[0], SITE)).toMatchObject({ stored: false, total: 0, counts: null });
    expect(invoke(IPC_CHANNELS.DB_BROKEN_LINKS, 'nope')).toBeNull();
  });
});
