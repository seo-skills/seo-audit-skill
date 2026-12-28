/**
 * URLs that redirect, against a real server: the page one leads to is judged
 * once, under its own address when the crawl has it there, and the URL itself
 * keeps its row with the redirect and nothing of the page.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Auditor } from '../audit/auditor.js';
import { coverageLine } from '../reporters/coverage-line.js';
import { REDIRECT_RULES } from './redirect-pages.js';
import { passedPages, ruleTallies } from '../scoring/rule-tally.js';
import { getRulePages } from '../dashboard/queries.js';
import { getPageDetail } from '../dashboard/pages.js';
import { listAuditLinks } from '../dashboard/links.js';
import { AuditWriter } from '../storage/audit-writer.js';
import { folderTree } from '../storage/audits-db/folders.js';
import { listDuplicateGroups } from '../dashboard/site-views.js';
import { tempDatabase } from '../storage/audits-db/test-fixtures.js';
import type { AuditResult } from '../types.js';

type Site = Record<string, { to: string; status?: number } | { links?: string[]; title?: string }>;

let server: http.Server;
let base: string;
let site: Site = {};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const page = site[req.url ?? '/'];
    if (!page) return void res.writeHead(404, { 'content-type': 'text/html' }).end('<!doctype html><title>Not found</title>');
    if ('to' in page) return void res.writeHead(page.status ?? 301, { location: page.to }).end();
    // No meta description, on every page: a finding to count
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(
      `<!doctype html><html lang="en"><head><title>${page.title ?? `The page at ${req.url}`}</title></head><body><main><h1>Heading of ${req.url}</h1>` +
        `<p>Text of ${req.url}</p>${(page.links ?? []).map((to) => `<a href="${to}">Go to ${to}</a>`).join(' ')}</main></body></html>`
    );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());
const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

async function crawl(given: Site, maxPages = 20) {
  site = given;
  const { db, cleanup } = tempDatabase();
  cleanups.push(cleanup);
  const run = { crawl: true, maxPages, concurrency: 2, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 30_000 };
  const writer = AuditWriter.begin(`${base}/`, { db, run });
  const auditor = new Auditor({ perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false }, recorder: writer });
  const result = await auditor.auditWithCrawl(`${base}/`, maxPages, 2);
  const { auditId } = writer.complete(result);
  return { db, auditId, result, records: auditor.getPageRecords(), metrics: auditor.getPageMetrics() };
}

/** Rules with a result on a page, whatever it is */
const rulesOn = (result: AuditResult, path: string) =>
  result.categoryResults.flatMap(({ results }) => results).filter((row) => row.details?.['pageUrl'] === base + path).map(({ ruleId }) => ruleId);
const tally = (result: AuditResult, ruleId: string) => result.categoryResults.flatMap(ruleTallies).find((rule) => rule.ruleId === ruleId)!;
const missing = 'core-description-present';

describe('a URL that redirects to a page the crawl has too', () => {
  const PAGES: Site = { '/': { links: ['/blog/new', '/about'] }, '/blog/new': { links: ['/', '/about'] }, '/about': { links: ['/'] } };
  const WITH: Site = { ...PAGES, '/about': { links: ['/', '/blog/old'] }, '/blog/old': { to: '/blog/new' } };

  it('is a redirect row, and the page is judged once', async () => {
    const { result, records, metrics } = await crawl(WITH);
    expect(rulesOn(result, '/blog/old')).toEqual([]);
    expect(rulesOn(result, '/blog/new')).toContain(missing);
    expect(tally(result, missing)).toMatchObject({ failed: 3, passed: 0, notMeasured: 0 });
    expect(records.find(({ url }) => url === `${base}/blog/old`)).toMatchObject({
      state: 'redirect', firstStatus: 301, statusCode: 200, redirects: 1, redirectTarget: `${base}/blog/new`, finalUrl: `${base}/blog/new`,
      indexability: 'redirect', indexabilityReason: `redirects to ${base}/blog/new`, inlinks: 1, depth: 2,
      title: null, h1: null, wordCount: null, images: null, outlinks: null, externalLinks: null, metrics: {},
    });
    expect(metrics.map(({ url }) => url)).not.toContain(`${base}/blog/old`);
    // Nothing is dropped: the URL is still in the lists, with where it leads
    expect(result.crawledPages).toBe(4);
    expect(result.coverage).toMatchObject({ measured: 4, redirected: 1, redirectedPages: [`${base}/blog/old`] });
    expect(result.coverage!.pages).toContain(`${base}/blog/old`);
    expect(result.coverage).not.toHaveProperty('redirectsJudged');
    expect(result.coverage!.finalUrls).toMatchObject({ [`${base}/blog/old`]: `${base}/blog/new` });
  });

  it('runs the rules about redirects on it, and those alone', async () => {
    const { result } = await crawl({ ...WITH, '/blog/old': { to: '/blog/new', status: 302 } });
    expect(rulesOn(result, '/blog/old')).toEqual(['redirect-type']);
    for (const rule of result.categoryResults.flatMap(ruleTallies)) {
      expect(rule.passed + rule.warned + rule.failed + rule.notMeasured, rule.ruleId).toBe(REDIRECT_RULES.has(rule.ruleId) ? 4 : 3);
    }
    const passed = passedPages(result);
    expect(passed(tally(result, 'redirect-broken'))).toContain(`${base}/blog/old`);
    expect(passed(tally(result, 'core-title-present'))).toHaveLength(3);
  });

  it('scores the site as if it had no such URL, but for the link to it', async () => {
    // Heavy with findings, so that meeting it four times over would show
    const heavy: Site = { ...WITH, '/about': { links: ['/', '/a', '/b', '/c', '/d'] }, '/a': { to: '/blog/new' }, '/b': { to: '/blog/new' }, '/c': { to: '/blog/new' }, '/d': { to: '/blog/new' } };
    const [without, many] = [await crawl(PAGES), await crawl(heavy)];
    const scores = ({ result }: typeof many) => Object.fromEntries(result.categoryResults.filter(({ categoryId }) => categoryId !== 'links').map(({ categoryId, score }) => [categoryId, score]));
    expect(scores(many)).toEqual(scores(without));
    expect(many.result.coverage!.redirectedPages).toHaveLength(4);
  });

  it('counts once in what is stored: checks, folders, duplicates, links', async () => {
    const { db, auditId } = await crawl(WITH);
    const { id } = db.getAudit(auditId)!;
    expect(getRulePages(db, auditId, missing)!.pages.map(({ pageUrl }) => pageUrl.slice(base.length)).sort()).toEqual(['/', '/about', '/blog/new']);
    expect(getRulePages(db, auditId, 'redirect-type')!.pages.map(({ pageUrl }) => pageUrl.slice(base.length))).toContain('/blog/old');
    const [host] = folderTree(db.getDb(), id, { depth: 2 }).folders;
    expect(host).toMatchObject({ pages: 4, checkedPages: 4, failPages: 3 });
    expect(host!.children).toEqual([expect.objectContaining({ path: '/blog', pages: 2, failPages: 1 })]);
    expect(listDuplicateGroups(db, auditId)!.kinds.every(({ groups, reportedRedirects }) => groups === 0 && !reportedRedirects)).toBe(true);
    // One link out: the redirect. The links of the page are the page's
    expect(listAuditLinks(db, auditId, `${base}/blog/old`, { direction: 'out' })!.rows.map(({ target }) => target.url)).toEqual([`${base}/blog/new`]);
    expect(db.getAuditPages(id)).toHaveLength(4);
    const detail = getPageDetail(db, auditId, `${base}/blog/old`)!;
    expect(detail.issues).toEqual([]);
    expect(detail.passed).toEqual({ count: REDIRECT_RULES.size, unknown: 0 });
  });

  it('takes a chain of two for the one page at its end', async () => {
    const { result, records } = await crawl({ '/': { links: ['/first', '/second', '/end'] }, '/first': { to: '/second' }, '/second': { to: '/end' }, '/end': { links: ['/'] } });
    const states = Object.fromEntries(records.map(({ url, state, redirects }) => [url.slice(base.length), [state, redirects]]));
    expect(states).toEqual({ '/': ['audited', 0], '/first': ['redirect', 2], '/second': ['redirect', 1], '/end': ['audited', 0] });
    expect(tally(result, missing).failed).toBe(2);
  });

  it('reports a redirect to an error page on the redirect and the error once', async () => {
    const { result } = await crawl({ '/': { links: ['/old', '/gone'] }, '/old': { to: '/gone' } });
    expect(rulesOn(result, '/old')).toEqual(['redirect-broken']);
    expect(rulesOn(result, '/gone')).not.toContain('redirect-broken');
  });
});

it('a URL that only redirects has no title that went away since the audit that read the page behind it', async () => {
  const { db, auditId } = await crawl({ '/': { links: ['/old', '/new'] }, '/old': { to: '/new' }, '/new': {} });
  const { id } = db.getAudit(auditId)!;
  const raw = db.getDb();
  const copy = Number(raw.prepare("INSERT INTO audits (audit_id, domain, start_url, status, overall_score, total_rules) SELECT 'before', domain, start_url, 'completed', 90, 1 FROM audits WHERE id = ?").run(id).lastInsertRowid);
  raw.prepare("INSERT INTO audit_pages (audit_id, position, url, final_url, state, status_code, first_status, redirects, redirect_target, inlinks, title, indexability) SELECT ?, position, url, final_url, 'audited', status_code, first_status, redirects, redirect_target, inlinks, 'A title', 'indexable' FROM audit_pages WHERE audit_id = ?").run(copy, id);
  const changes = db.getPageFactChanges(id, copy, { facts: ['title', 'indexability', 'redirectTarget'] });
  expect(changes.map(({ url }) => url.slice(base.length))).toEqual(['/', '/new']);
});

describe('a page the crawl has under no address of its own', () => {
  it('is judged once, on the first URL that leads to it', async () => {
    const { result, records } = await crawl({ '/': { links: ['/old-b', '/old-a'] }, '/old-a': { to: '/hidden' }, '/old-b': { to: '/hidden' }, '/hidden': {} }, 3);
    expect(records.map(({ url, state, title }) => [url.slice(base.length), state, title]).sort()).toEqual([
      ['/', 'audited', 'The page at /'],
      ['/old-a', 'audited', 'The page at /hidden'],
      ['/old-b', 'redirect', null],
    ]);
    expect(rulesOn(result, '/old-a')).toContain(missing);
    expect(tally(result, missing).failed).toBe(2);
    expect(result.coverage).toMatchObject({ redirected: 2, redirectsJudged: 1, redirectedPages: [`${base}/old-b`] });
    // Two pages are judged where one URL is a page: the line says why
    expect(coverageLine(result)).toContain('Of 3 URLs: 1 page, 2 redirected to a page (1 of them judged as that page, which the crawl has under no other address)');
  });
});

describe('a URL that is asked for by name', () => {
  it('starts a crawl on the page it lands on, audited in full', async () => {
    const { result, records } = await crawl({ '/': { to: '/en' }, '/en': { links: ['/en', '/one'] }, '/one': { links: ['/'] } });
    expect(records.map(({ url, state }) => [url.slice(base.length), state])).toEqual([['/', 'audited'], ['/one', 'audited']]);
    expect(rulesOn(result, '/')).toContain(missing);
    expect(result.overallScore).toBeGreaterThan(0);
    expect(result.coverage).not.toHaveProperty('redirectedPages');
  });

  it('is audited in full on its own', async () => {
    site = { '/old': { to: '/new' }, '/new': {} };
    const result = await new Auditor({ externalLinks: { enabled: false } }).audit(`${base}/old`);
    expect(rulesOn(result, '/old')).toContain(missing);
    expect(result.categoryResults.length).toBeGreaterThan(15);
    expect(result.overallScore).toBeGreaterThan(0);
  });

  it('is left to the other site when it leads there', async () => {
    const { result, records } = await crawl({ '/': { links: ['/out'] }, '/out': { to: base.replace('127.0.0.1', 'localhost') + '/elsewhere' }, '/elsewhere': {} });
    expect(records.find(({ url }) => url.endsWith('/out'))).toMatchObject({ state: 'off-host', firstStatus: 301 });
    expect(rulesOn(result, '/out')).toEqual([]);
    expect(result.coverage).toMatchObject({ offHost: 1 });
  });
});
