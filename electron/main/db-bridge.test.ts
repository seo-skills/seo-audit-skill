/**
 * The desktop app's comparison handlers answer with exactly what the shared
 * queries return, so with what the CLI and the dashboard show. Electron itself
 * is replaced: only the handlers it is given matter here.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const save = vi.hoisted(() => vi.fn());
const handlers = vi.hoisted(() => new Map<string, (event: unknown, ...args: any[]) => unknown>());
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: (event: unknown, ...args: any[]) => unknown) => handlers.set(channel, handler) },
  dialog: { showSaveDialog: (options: { defaultPath: string }) => save(options) },
  app: { getPath: () => '', on: () => {} },
  BrowserWindow: class {},
  session: {},
}));

import { AuditsDatabase } from '@core/storage/audits-db/index.js';
import { makeAuditResult, saveFilesAudit, saveLinkedAudit } from '@core/storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '@core/storage/save-audit.js';
import { compareChangedPages, compareChanges, comparePage, compareStored } from '@core/dashboard/comparison.js';
import { IPC_CHANNELS } from '../shared/ipc-types.js';
import { registerDbHandlers } from './db-bridge.js';
import { registerPageHandlers } from './pages-bridge.js';
import { listAllLinks, listAuditLinks, listBrokenLinks } from '@core/dashboard/links.js';
import { registerSiteViewHandlers } from './site-views-bridge.js';
import { filesCsv, listAuditFiles } from '@core/dashboard/files.js';
import { getMenuCounts } from '@core/dashboard/menu-counts.js';
import { getSiteReports, siteReportsCsv } from '@core/dashboard/site-reports.js';
import { duplicatesCsv, foldersCsv, getRuleHistory, getSiteRuleHistory, ruleHistoryCsv, listAuditFolders, listDuplicateGroups } from '@core/dashboard/site-views.js';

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
  registerSiteViewHandlers();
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

  it('picks the audit of the same kind, and lists the change since it', () => {
    const db = AuditsDatabase.getInstance();
    const site = 'https://kinds.test/';
    const save = (crawl: boolean, score: number) =>
      saveAuditToDatabase(makeAuditResult(site, { core: { 'core-title-present': [{ pageUrl: site, status: 'pass' }] } }, score), { db, run: { crawl } as never }).auditId;
    const [first, page, last] = [save(true, 60), save(false, 90), save(true, 65)] as [string, string, string];
    expect(invoke(IPC_CHANNELS.DB_COMPARE, last)).toMatchObject({ previous: { auditId: first }, scoreDelta: 5 });
    expect(invoke(IPC_CHANNELS.DB_COMPARE, page)).toBeNull();
    expect(invoke(IPC_CHANNELS.DB_LIST_AUDITS, { domain: 'kinds.test' })).toMatchObject([{ change: 5 }, { change: null }, { change: null }]);
  });

  it('passes over a crawl that read far less, and says so', () => {
    const db = AuditsDatabase.getInstance();
    const site = 'https://sizes.test/';
    const crawl = (pages: number) =>
      saveAuditToDatabase(makeAuditResult(site, { core: { 'core-title-present': Array.from({ length: pages }, (_, i) => ({ pageUrl: `${site}${i || ''}`, status: 'pass' as const })) } }, 80), { db, run: { crawl: true } as never }).auditId;
    const [whole, cut, last] = [crawl(12), crawl(1), crawl(12)];
    expect(invoke(IPC_CHANNELS.DB_COMPARE, last)).toMatchObject({ previous: { auditId: whole }, notices: [{ code: 'passed-over', message: expect.stringContaining(cut!) }] });
    expect(invoke(IPC_CHANNELS.DB_COMPARE_CHANGES, last)).toMatchObject({ previousAuditId: whole });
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
    for (const all of [{}, { list: 'targets', check: 'broken' }, { list: 'anchors', limit: 1 }] as const) expect(invoke(IPC_CHANNELS.DB_ALL_LINKS, id, all)).toEqual(listAllLinks(db, id, all));
    expect(invoke(IPC_CHANNELS.DB_ALL_LINKS, id)).toMatchObject({ total: 3 });
    expect(invoke(IPC_CHANNELS.DB_ALL_LINKS, 'nope')).toBeNull();
    // Stored without its links, and an audit that does not exist
    expect(invoke(IPC_CHANNELS.DB_LIST_LINKS, ids[0], SITE)).toMatchObject({ stored: false, total: 0, counts: null });
    expect(invoke(IPC_CHANNELS.DB_BROKEN_LINKS, 'nope')).toBeNull();
  });
});

describe('files over IPC', () => {
  it('are what the shared queries return, and are saved whole', async () => {
    const db = AuditsDatabase.getInstance();
    const id = saveFilesAudit(db, 'https://files.desktop.test/');
    const query = { kind: 'script', sort: 'url', limit: 1, uses: 1 } as const;
    expect(invoke(IPC_CHANNELS.DB_FILES, id, query)).toEqual(listAuditFiles(db, id, query));
    expect(invoke(IPC_CHANNELS.DB_FILES, id)).toMatchObject({ stored: true, total: 7 });
    expect(invoke(IPC_CHANNELS.DB_FILES, ids[0])).toMatchObject({ stored: false, total: 0 });
    expect(invoke(IPC_CHANNELS.DB_FILES, '2020-01-01-aaaaaa')).toBeNull();
    const file = join(home, 'files.csv');
    save.mockResolvedValue({ canceled: false, filePath: file });
    expect(await handlers.get(IPC_CHANNELS.DB_EXPORT_FILES)!({}, id, query, 'semicolon')).toBe(file);
    expect(save).toHaveBeenLastCalledWith({ defaultPath: `files.desktop.test-files-${id}.csv` });
    expect(readFileSync(file, 'utf8')).toBe(filesCsv(listAuditFiles(db, id, { kind: 'script', sort: 'url', limit: -1 })!, ';'));
    expect(readFileSync(file, 'utf8').trim().split('\r\n')).toHaveLength(1 + 3);
  });
});

describe('folders, histories and duplicates over IPC', () => {
  it('counts the lists of the menu', () => {
    const counts = invoke(IPC_CHANNELS.DB_MENU_COUNTS, ids[0]);
    expect(counts).toEqual(getMenuCounts(AuditsDatabase.getInstance(), ids[0]!));
    expect(counts).toMatchObject({ files: null, fixes: 1 });
    expect(invoke(IPC_CHANNELS.DB_MENU_COUNTS, '2020-01-01-aaaaaa')).toBeNull();
  });

  it('answer with what the shared queries return', () => {
    const db = AuditsDatabase.getInstance();
    const last = ids[1]!;
    const folders = { depth: 1, ruleIds: ['core-title-present'] };
    expect(invoke(IPC_CHANNELS.DB_FOLDERS, last, folders)).toEqual(listAuditFolders(db, last, folders));
    expect(invoke(IPC_CHANNELS.DB_RULE_HISTORY, { auditId: last, affected: true })).toEqual(getRuleHistory(db, last, { affected: true }));
    expect(invoke(IPC_CHANNELS.DB_RULE_HISTORY, { domain: 'desktop.test' })).toEqual(getSiteRuleHistory(db, 'desktop.test'));
    expect(getRuleHistory(db, last)!.rules[0]).toMatchObject({ fail: [1, 0], warn: [1, 1] });
    expect(invoke(IPC_CHANNELS.DB_DUPLICATES, last, { kinds: ['title'] })).toEqual(listDuplicateGroups(db, last, { kinds: ['title'] }));
  });

  it('answer null for an audit that is not there, and say what is wrong with a query', () => {
    expect(invoke(IPC_CHANNELS.DB_FOLDERS, '2020-01-01-aaaaaa')).toBeNull();
    expect(invoke(IPC_CHANNELS.DB_RULE_HISTORY, { domain: 'nowhere.test' })).toBeNull();
    expect(invoke(IPC_CHANNELS.DB_RULE_HISTORY, {})).toBeNull();
    expect(invoke(IPC_CHANNELS.DB_DUPLICATES, '2020-01-01-aaaaaa')).toBeNull();
    expect(() => invoke(IPC_CHANNELS.DB_FOLDERS, ids[1], { folder: '/shop' })).toThrow('/shop');
  });

  it('are saved whole to the file the person chooses', async () => {
    const db = AuditsDatabase.getInstance();
    const id = ids[1]!;
    const run = (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args);
    const file = join(home, 'view.csv');
    save.mockResolvedValue({ canceled: false, filePath: file });
    expect(await run(IPC_CHANNELS.DB_EXPORT_FOLDERS, id, { limit: 1 }, 'comma')).toBe(file);
    expect(save).toHaveBeenLastCalledWith({ defaultPath: `desktop.test-folders-${id}.csv` });
    expect(readFileSync(file, 'utf8')).toBe(foldersCsv(listAuditFolders(db, id, { depth: 20, limit: -1 })!));
    expect(await run(IPC_CHANNELS.DB_EXPORT_DUPLICATES, id, {}, 'tab')).toBe(file);
    expect(save).toHaveBeenLastCalledWith({ defaultPath: `desktop.test-duplicates-${id}.tsv` });
    expect(readFileSync(file, 'utf8')).toBe(duplicatesCsv(listDuplicateGroups(db, id, { limit: -1, members: -1 })!, '\t'));
    const narrowed = { ruleIds: ['core-title-present'], limit: 10 };
    expect(await run(IPC_CHANNELS.DB_EXPORT_HISTORY, id, narrowed, 'semicolon')).toBe(file);
    expect(save).toHaveBeenLastCalledWith({ defaultPath: `desktop.test-history-${id}.csv` });
    expect(readFileSync(file, 'utf8')).toBe(ruleHistoryCsv(getRuleHistory(db, id, narrowed)!, ';'));
    await run(IPC_CHANNELS.DB_EXPORT_HISTORY, id, { search: 'nothing like it' }, 'comma');
    expect(readFileSync(file, 'utf8').trim().split('\r\n')).toHaveLength(1);
    save.mockResolvedValue({ canceled: true });
    expect(await run(IPC_CHANNELS.DB_EXPORT_FOLDERS, id, {}, 'comma')).toBeNull();
    expect(await run(IPC_CHANNELS.DB_EXPORT_FOLDERS, '2020-01-01-aaaaaa', {}, 'comma')).toBeNull();
  });
});

describe('the reports over IPC', () => {
  it('are what the shared query returns, and null for an audit that is not there', () => {
    const db = AuditsDatabase.getInstance();
    const id = saveLinkedAudit(db, SITE);
    const query = { sections: ['pages', 'links'], against: null } as const;
    const answer = invoke(IPC_CHANNELS.DB_SITE_REPORTS, id, query);
    expect(answer).toEqual(getSiteReports(db, id, { ...query, sections: [...query.sections] }));
    expect(answer).toMatchObject({ previous: null, sections: [{ id: 'pages' }, { id: 'links' }] });
    expect(invoke(IPC_CHANNELS.DB_SITE_REPORTS, '2020-01-01-aaaaaa')).toBeNull();
    expect(() => invoke(IPC_CHANNELS.DB_SITE_REPORTS, id, { against: '2020-01-01-aaaaaa' })).toThrow('no stored audit');
  });

  it('are saved to the file the person chooses', async () => {
    const id = ids[1]!;
    const file = join(home, 'reports.csv');
    const run = (...args: unknown[]) => handlers.get(IPC_CHANNELS.DB_EXPORT_SITE_REPORTS)!({}, ...args);
    save.mockResolvedValue({ canceled: false, filePath: file });
    expect(await run(id, { sections: ['content'] }, 'tab')).toBe(file);
    expect(save).toHaveBeenLastCalledWith({ defaultPath: `desktop.test-reports-${id}.tsv` });
    expect(readFileSync(file, 'utf8')).toBe(siteReportsCsv(getSiteReports(AuditsDatabase.getInstance(), id, { sections: ['content'] })!, '\t'));
    save.mockResolvedValue({ canceled: true });
    expect(await run(id, {}, 'comma')).toBeNull();
  });
});
