/** The statuses a running crawl counts are the ones its page list has once it is stored. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import '../rules/loader.js';
import { getAuditsDatabase } from '../storage/index.js';
import { countPages } from '../storage/audits-db/page-explorer.js';
import { AuditSession, type RunState } from './audit-session.js';

let server: http.Server;
let base: string;
const NAMES = ['ok', 'moved', 'loop', 'gone', 'broken', 'silent'];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const html = (status: number, body: string, headers = {}) => void res.writeHead(status, { 'content-type': 'text/html', ...headers }).end(body);
    const page = (title: string) => `<!doctype html><html lang="en"><title>${title}</title><h1>${title}</h1><p>${`Words of ${title}. `.repeat(40)}</p>`;
    switch (req.url) {
      case '/':
        return html(200, page('Home') + NAMES.map((name) => `<a href="/${name}">${name}</a>`).join(' '));
      case '/ok':
        return html(200, page('Ok'));
      case '/moved':
        return html(301, '', { location: '/ok' });
      case '/loop':
        return html(302, '', { location: '/loop' });
      case '/broken':
        return html(500, page('Broken'));
      case '/silent':
        return void req.socket.destroy();
      default:
        return html(404, page('Gone'));
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => void server.close());

it('counts each page once, by its first answer', async () => {
  const session = new AuditSession({ source: 'dashboard', auditorOptions: { perHostDelayMs: 0, delayMs: 0, externalLinks: { enabled: false } } });
  const states: RunState[] = [];
  session.subscribe((state) => states.push(state));
  await session.start({ url: base, crawl: true, maxPages: 20 });

  for (const { byStatus, crawl } of states) {
    // Null until a page has answered
    expect(byStatus === null ? 0 : Object.values(byStatus).reduce((sum, count) => sum + count, 0)).toBe(crawl?.crawled ?? 0);
  }
  const { byStatus, auditId, recentProblems } = session.getState();
  const db = getAuditsDatabase();
  const listed = (filter: string) => countPages(db.getDb(), db.getAudit(auditId!)!.id, { filters: [filter] });
  expect(byStatus).toEqual({
    '2xx': listed('status=2xx'),
    '3xx': listed('status=3xx'),
    '4xx': listed('status=4xx'),
    '5xx': listed('status=5xx'),
    none: listed('status:empty'),
    other: listed('status!=2xx,3xx,4xx,5xx'),
  });
  expect(byStatus).toMatchObject({ '3xx': 2, '4xx': 1, '5xx': 1, none: 1 });
  expect(recentProblems.length).toBeGreaterThan(0);
  expect(recentProblems.every((problem) => problem.pageUrl?.startsWith(base))).toBe(true);
}, 60_000);
