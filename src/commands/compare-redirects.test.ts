/** `compare --fail-on-new-issues` on a site where a URL starts to redirect, against a real server */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../rules/loader.js';
import { Auditor } from '../audit/auditor.js';
import { compareChanges } from '../dashboard/comparison.js';
import { AuditWriter } from '../storage/audit-writer.js';
import { closeAuditsDatabase, getAuditsDatabase } from '../storage/index.js';
import { runCompare } from './compare.js';

let server: http.Server;
let base: string;
let site: { redirect: 301 | 302 | null; listed: boolean; linked: string } = { redirect: null, listed: false, linked: 'old' };

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const path = (req.url ?? '/').slice(1);
    const send = (type: string, body: string) => void res.writeHead(200, { 'content-type': type }).end(body);
    if (path === 'robots.txt') return send('text/plain', `User-agent: *\nAllow: /\nSitemap: ${base}sitemap.xml\n`);
    if (path === 'sitemap.xml') return send('application/xml', `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['', 'new', ...(site.listed ? ['old'] : [])].map((name) => `<url><loc>${base}${name}</loc></url>`).join('')}</urlset>`);
    if (path === 'old' && site.redirect) return void res.writeHead(site.redirect, { location: '/new' }).end();
    if (!['', 'new', 'old'].includes(path)) return void res.writeHead(404, { 'content-type': 'text/html' }).end('<!doctype html><title>Not found</title>');
    const links = path === '' ? ['new', site.linked] : [''];
    send('text/html; charset=utf-8', `<!doctype html><html lang="en"><head><title>The page ${path || 'home'} of the shop</title><link rel="canonical" href="${base}${path}"></head><body><main><h1>Page ${path}</h1><p>Text of ${path}.</p>${links.map((to) => `<a href="/${to}">Go to ${to || 'home'}</a>`).join(' ')}</main></body></html>`);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => void server.close());

let home: string;
let previousHome: string | undefined;
beforeEach(() => {
  previousHome = process.env['SEOMATOR_HOME'];
  process.env['SEOMATOR_HOME'] = home = mkdtempSync(join(tmpdir(), 'seomator-compare-redirects-'));
});
afterEach(() => {
  closeAuditsDatabase();
  if (previousHome === undefined) delete process.env['SEOMATOR_HOME'];
  else process.env['SEOMATOR_HOME'] = previousHome;
  rmSync(home, { recursive: true, force: true });
});

async function crawl(given: typeof site): Promise<string> {
  site = given;
  const run = { crawl: true, maxPages: 20, concurrency: 2, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 30_000 };
  const writer = AuditWriter.begin(base, { db: getAuditsDatabase(), run });
  const auditor = new Auditor({ perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false }, recorder: writer });
  const result = await auditor.auditWithCrawl(base, 20, 2);
  return writer.complete(result, { site: auditor.getSiteFiles() }).auditId;
}

/** The gate, and the checks that trip it */
async function gate(from: string, to: string) {
  const trips = compareChanges(getAuditsDatabase(), to, from)!.issues.filter((rule) => !rule.advisory && rule.appeared + rule.onNewPages + rule.onBrokenPages > 0).map(({ ruleId }) => ruleId).sort();
  const spies = (['log', 'error'] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
  await runCompare(undefined, { json: true, trend: false, failOnRegression: false, failOnNewIssues: true, from, to });
  spies.forEach((spy) => spy.mockRestore());
  const exitCode = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return { exitCode, trips };
}

it('trips on the link to a URL that redirects now, and on nothing the page it leads to has', async () => {
  const before = await crawl({ redirect: null, listed: false, linked: 'old' });
  const after = await crawl({ redirect: 301, listed: false, linked: 'old' });
  expect(await gate(before, after)).toEqual({ exitCode: 1, trips: ['links-redirect-chains'] });
  // It redirects in both: nothing is new
  expect(await gate(after, await crawl(site))).toEqual({ exitCode: 0, trips: [] });
  // Once the link names the new address, nobody asks for the old one
  expect(await gate(before, await crawl({ ...site, linked: 'new' }))).toEqual({ exitCode: 0, trips: [] });
});

it('trips on a redirect that is not permanent, and on one the sitemap lists', async () => {
  const temporary = await gate(await crawl({ redirect: null, listed: false, linked: 'old' }), await crawl({ redirect: 302, listed: false, linked: 'old' }));
  expect(temporary).toEqual({ exitCode: 1, trips: ['links-redirect-chains', 'redirect-type'] });
  const listed = await gate(await crawl({ redirect: null, listed: true, linked: 'new' }), await crawl({ redirect: 301, listed: true, linked: 'new' }));
  expect(listed.exitCode).toBe(1);
  expect(listed.trips).toContain('crawl-sitemap-non-200');
  expect(listed.trips.every((ruleId) => ruleId.startsWith('crawl-sitemap-'))).toBe(true);
});
