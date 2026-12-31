/** The browser's transport asks the dashboard for what the desktop app gets over IPC: the same query, the same answer */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { makeAuditResult, saveFilesAudit, tempDatabase } from '@core/storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '@core/storage/save-audit.js';
import { createServer } from '@core/dashboard/server.js';
import { createSiteViewRoutes } from '@core/dashboard/site-views-api.js';
import { getRuleHistory, getSiteRuleHistory, listAuditFolders, listDuplicateGroups } from '@core/dashboard/site-views.js';
import { listAuditFiles } from '@core/dashboard/files.js';
import type { DuplicateQuery, FileQuery, FolderQuery } from '../../electron/shared/ipc-types.js';
import { httpApi } from './http-api.js';

const { db, cleanup } = tempDatabase();
const PAGES = ['', 'blog/a', 'blog/b', 'help/c'].map((path) => `https://shop.test/${path}`);
let server: Server;
let auditId: string;
beforeAll(async () => {
  const titles = PAGES.map((pageUrl, index) => ({ pageUrl, status: index % 2 ? ('fail' as const) : ('warn' as const) }));
  const result = makeAuditResult(PAGES[0]!, { core: { 'core-title-unique': titles, 'core-h1-present': titles.slice(1, 2) } });
  for (const one of result.categoryResults[0]!.results) one.details = { ...one.details, title: 'Same title' };
  ({ auditId } = saveAuditToDatabase(result, { db }));
  ({ server } = createServer({ routes: createSiteViewRoutes({ db: () => db }), token: 'token' }));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const real = globalThis.fetch;
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.stubGlobal('fetch', (path: string, init: RequestInit) => real(`${base}${path}`, { ...init, headers: { ...init.headers, 'X-SEOmator-Token': 'token', connection: 'close' } }));
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await new Promise((done) => server.close(done));
  cleanup();
});

it('for folders', async () => {
  const queries: FolderQuery[] = [{}, { folder: 'shop.test/blog' }, { depth: 1, ruleIds: ['core-title-unique', 'core-h1-present'], categories: ['core'], affected: true, sort: '-fails', limit: 1, offset: 0, rules: 1 }];
  for (const query of queries) expect(await httpApi.listFolders(auditId, query)).toEqual(listAuditFolders(db, auditId, query));
  expect(await httpApi.listFolders('2020-01-01-aaaaaa')).toBeNull();
  await expect(httpApi.listFolders(auditId, { folder: 'shop.test/none' })).rejects.toThrow('shop.test/none');
});

it('for a history, by audit and by site', async () => {
  const query = { ruleIds: ['core-title-unique'], categories: ['core'], affected: true, partial: false, allKinds: true, limit: 3 };
  expect(await httpApi.getRuleHistory({ auditId, ...query })).toEqual(getRuleHistory(db, auditId, query));
  expect(await httpApi.getRuleHistory({ domain: 'shop.test' })).toEqual(getSiteRuleHistory(db, 'shop.test'));
  expect(await httpApi.getRuleHistory({ domain: 'nowhere.test' })).toBeNull();
});

it('for duplicate groups', async () => {
  const queries: DuplicateQuery[] = [{}, { kinds: ['title', 'h1'], state: 'open', search: 'blog', limit: 5, offset: 0, members: 1, memberOffset: 1 }, { url: PAGES[1]! }];
  for (const query of queries) expect(await httpApi.listDuplicates(auditId, query)).toEqual(listDuplicateGroups(db, auditId, query));
});

it('for files', async () => {
  const id = saveFilesAudit(db, 'https://files.test/');
  const queries: FileQuery[] = [
    {}, { kind: 'script', check: 'unverified', scope: 'other', search: 'lib', status: '4xx', format: 'js', host: 'cdn.other.test', pages: '2-2', bytes: 'none', sort: '-url', limit: 5, offset: 0, uses: 1, usesOffset: 1 },
    { file: 'https://files.test/%C3%A7anta.svg' },
  ];
  for (const query of queries) {
    const answer = await httpApi.listFiles(id, query);
    expect(answer).toEqual(listAuditFiles(db, id, query));
    expect(answer!.total).toBeGreaterThan(0);
  }
  expect(await httpApi.listFiles('2020-01-01-aaaaaa')).toBeNull();
  await expect(httpApi.listFiles(id, { bytes: 'big' })).rejects.toThrow('not a range of bytes');
});
