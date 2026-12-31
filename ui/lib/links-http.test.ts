/** The browser's link reads against the real routes: every option of a query reaches the server */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createServer } from '../../src/dashboard/server.js';
import { createLinkRoutes } from '../../src/dashboard/links-api.js';
import { listAllLinks, listAuditLinks, listBrokenLinks } from '../../src/dashboard/links.js';
import { saveLinkedAudit, tempDatabase } from '../../src/storage/audits-db/test-fixtures.js';
import { httpApi } from './http-api.js';

const SITE = 'https://ui.test/';
const { db, cleanup } = tempDatabase();
let server: Server;

beforeEach(async () => {
  ({ server } = createServer({ routes: createLinkRoutes({ db: () => db }), token: 'token' }));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const real = fetch;
  vi.stubGlobal('fetch', (path: string, init: RequestInit = {}) => real(base + path, { ...init, headers: { 'x-seomator-token': 'token' } }));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await new Promise((done) => server.close(done));
  cleanup();
});

it('answers as the shared queries do, and null for what the audit does not know', async () => {
  const id = saveLinkedAudit(db, SITE);
  const query = { direction: 'out', type: 'link', rel: 'followed', scope: 'internal', check: 'broken', status: '4xx', placement: 'content', search: 'gone', self: true, sort: '-url', limit: 5, offset: 0 } as const;
  expect(await httpApi.listLinks(id, SITE, query)).toEqual(listAuditLinks(db, id, SITE, query));
  expect((await httpApi.listLinks(id, SITE, query))!.total).toBe(1);
  expect((await httpApi.listLinks(id, `${SITE}a`))!.rows).toHaveLength(1);
  const broken = { scope: 'internal', check: 'broken', status: '404', search: 'gone', sort: 'links', limit: 5, offset: 0, sources: 1 } as const;
  expect(await httpApi.listBrokenLinks(id, broken)).toEqual(listBrokenLinks(db, id, broken));
  expect(await httpApi.listLinks(id, `${SITE}never`)).toBeNull();
  expect(await httpApi.listBrokenLinks('2020-01-01-abcdef')).toBeNull();
  // Every option takes something away here, so one that is lost on the way shows
  const all = { list: 'links', type: 'link', rel: 'followed', scope: 'internal', check: 'broken', status: '404', placement: 'content', search: 'gone', target: `${SITE}gone`, anchor: 'Gone too', self: true, repeated: true, sort: '-url', limit: 5, offset: 0 } as const;
  expect(await httpApi.listAllLinks(id, all)).toEqual(listAllLinks(db, id, all));
  expect((await httpApi.listAllLinks(id, all))!.total).toBe(1);
  expect((await httpApi.listAllLinks(id, { withoutAnchor: true }))!.total).toBe(0);
  expect((await httpApi.listAllLinks(id, { list: 'anchors', limit: 1, offset: 1 }))!).toMatchObject({ list: 'anchors', total: 3, rows: { length: 1 } });
  expect(await httpApi.listAllLinks('2020-01-01-abcdef')).toBeNull();
});
