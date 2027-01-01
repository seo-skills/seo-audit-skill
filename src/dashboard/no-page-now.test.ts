/**
 * A page that answers 200 and shows no page any more: an error screen passes
 * every check of an image or a link it no longer has. None of it is a fix, on
 * any surface, and the gate for new issues still sees what came.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import '../rules/loader.js';
import { Auditor } from '../audit/auditor.js';
import { runCompare } from '../commands/compare.js';
import { createMcpServer } from '../mcp/server.js';
import { AuditWriter } from '../storage/audit-writer.js';
import { closeAuditsDatabase, getAuditsDatabase, saveAuditToDatabase } from '../storage/index.js';
import { noLongerChecked } from '../storage/audits-db/crawl-diff-model.js';
import { makeAuditResult, page as pageRecord, type PageOutcome } from '../storage/audits-db/test-fixtures.js';
import { comparisonCsv } from './comparison-csv.js';
import { compareChanges, comparePage, compareStored, pairOf } from './comparison.js';

type State = 'page' | 'fixed' | 'error' | 'feed' | '500' | 'mixed';
let state: State = 'page';
let server: http.Server;
let base: string;
let page: string;
const home = process.env['SEOMATOR_HOME'];

const words = (n: number) => `<p>Lamp number ${n} hangs over a table and gives a warm light to the people who read, eat or talk beside it every evening.</p>`;
const PAGE = (fixed: boolean) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Lamps for a dining table and how to hang them</title></head><body><main><h1>Lamps</h1>${[1, 2, 3, 4, 5, 6].map(words).join('')}` +
  `<img src="/a.png"${fixed ? ' alt="A lamp of brass over a table"' : ''}><img src="/b.png"${fixed ? ' alt="A lamp of glass in a hall"' : ''}><a href="http://127.0.0.1:1/x" target="_blank">read more</a></main></body></html>`;
const ERROR = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>500 Internal Server Error</title></head><body><h1>500 Internal Server Error</h1></body></html>';
const FEED = '<?xml version="1.0"?><rss version="2.0"><channel><title>Lamps</title></channel></rss>';

const HOME = (fixed: boolean) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>A shop for lamps of every kind</title></head><body><main><h1>Shop</h1>${[7, 8, 9].map(words).join('')}<img src="/c.png"${fixed ? ' alt="The window of the shop"' : ''}><a href="/lamp">All our lamps</a></main></body></html>`;

/** The page alone, or a crawl of the home page and it */
async function audit(next: State, crawl = false): Promise<string> {
  state = next;
  const run = { crawl, maxPages: crawl ? 5 : 1, concurrency: 1, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 30_000 };
  const db = getAuditsDatabase();
  const options = { perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false } };
  if (crawl) {
    const writer = AuditWriter.begin(base, { db, run });
    const auditor = new Auditor({ ...options, recorder: writer });
    return writer.complete(await auditor.auditWithCrawl(base, 5, 1), { site: auditor.getSiteFiles() }).auditId;
  }
  const auditor = new Auditor(options);
  const result = await auditor.audit(page);
  return saveAuditToDatabase(result, { db, run, pages: auditor.getPageRecords(), site: auditor.getSiteFiles(), links: auditor.getPageLinks() }).auditId;
}

async function cli(from: string, to: string, options: { json?: boolean; failOnNewIssues?: boolean } = {}): Promise<{ text: string; exitCode: number }> {
  const lines: string[] = [];
  const spies = (['log', 'error'] as const).map((name) => vi.spyOn(console, name).mockImplementation((...args: unknown[]) => void lines.push(args.join(' '))));
  try {
    await runCompare(undefined, { json: false, trend: false, failOnRegression: false, from, to, ...options });
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
  const exitCode = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return { text: lines.join('\n'), exitCode };
}

type Id = State | `crawl ${State}`;
const ids = {} as Record<Id, string>;
beforeAll(async () => {
  process.env['SEOMATOR_HOME'] = mkdtempSync(join(tmpdir(), 'seomator-no-page-'));
  closeAuditsDatabase();
  server = http.createServer((req, res) => {
    if (req.url === '/') return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(HOME(state === 'mixed'));
    if (req.url !== '/lamp') return void res.writeHead(404, { 'content-type': 'text/html' }).end('<!doctype html><title>Not found</title>');
    const body = state === 'error' || state === 'mixed' || state === '500' ? ERROR : state === 'feed' ? FEED : PAGE(state === 'fixed');
    res.writeHead(state === '500' ? 500 : 200, { 'content-type': 'text/html; charset=utf-8' }).end(body);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  page = `${base}lamp`;
  for (const one of ['page', 'fixed', 'error', 'feed'] as const) ids[one] = await audit(one);
  for (const one of ['page', 'error', '500', 'mixed'] as const) ids[`crawl ${one}`] = await audit(one, true);
}, 60_000);
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  closeAuditsDatabase();
  rmSync(process.env['SEOMATOR_HOME']!, { recursive: true, force: true });
  if (home === undefined) delete process.env['SEOMATOR_HOME'];
  else process.env['SEOMATOR_HOME'] = home;
  await new Promise((done) => server.close(done));
});

const changes = (to: Id, from: Id = 'page') => compareChanges(getAuditsDatabase(), ids[to], ids[from])!;
const compared = (to: Id, from: Id = 'page') => compareStored(getAuditsDatabase(), ids[to], ids[from])!;
const own = (to: Id, from: Id = 'page') => changes(to, from).issues.filter(({ site }) => !site);

describe('a page that shows an error with status 200 now', () => {
  it('resolves nothing, and counts its issues as no longer checked', () => {
    const issues = own('error');
    expect(issues.filter(({ resolved }) => resolved > 0)).toEqual([]);
    expect(issues.filter(({ lighter }) => lighter > 0)).toEqual([]);
    const alt = issues.find(({ ruleId }) => ruleId === 'images-alt-present')!;
    expect(alt).toMatchObject({ before: 1, after: 0, resolved: 0, notMeasuredNow: 1, noPageNow: 1 });
    expect(alt.whyNotMeasured).toContain('answered 200 but shows an error');
    expect(alt.summary).toContain('1 not measured now (no longer checked: the address shows no page now, which fixes nothing)');
    for (const rule of issues) expect(rule.before, rule.ruleId).toBe(rule.stayed + rule.resolved + rule.onGonePages + rule.onErrorPages + rule.onUnseenPages + rule.notMeasuredNow);
    expect(changes('error').pages.kinds['issues-resolved']).toBe(0);
  });

  it('is treated as one that answers an error status: neither has a fix', () => {
    expect(own('crawl 500', 'crawl page').filter(({ resolved }) => resolved > 0)).toEqual([]);
    expect(own('crawl error', 'crawl page').filter(({ resolved }) => resolved > 0)).toEqual([]);
    expect(own('crawl error', 'crawl page').find(({ ruleId }) => ruleId === 'images-alt-present')).toMatchObject({ onGonePages: 0, noPageNow: 1 });
    expect(own('crawl 500', 'crawl page').find(({ ruleId }) => ruleId === 'images-alt-present')).toMatchObject({ onGonePages: 1, noPageNow: 0 });
    expect(changes('crawl 500', 'crawl page').noPage).toBeNull();
    // An error that only changed its status to 200 is no server error that was fixed
    expect(own('crawl error', 'crawl 500').find(({ ruleId }) => ruleId === 'technical-server-error')).toMatchObject({ resolved: 0, noPageNow: 1 });
  });

  it('is the same for a feed in place of the page', () => {
    expect(own('feed').filter(({ resolved }) => resolved > 0)).toEqual([]);
    expect(changes('feed').noPage).toMatchObject({ pages: 1, why: expect.stringContaining('a feed') });
  });

  it('is said in a notice that leaves the verdict, and no better category is a fix', () => {
    const { notices, comparable, categoryDeltas, rules } = compared('error');
    const notice = notices.find(({ code }) => code === 'no-page-now')!;
    expect(notice).toMatchObject({ material: false });
    expect(notice.message).toContain(`1 address of both audits answers 200 and shows no page now. ${noLongerChecked(own('error'))} issues it had are no longer checked, and not fixed.`);
    expect(comparable).toBe(true);
    const gains = categoryDeltas.filter(({ delta }) => delta > 0);
    expect(gains.map(({ categoryId }) => categoryId)).toContain('images');
    expect(gains.every(({ gainNotFixed }) => gainNotFixed)).toBe(true);
    expect(rules.improved.filter(({ fixed, pages }) => fixed && !pages?.site)).toEqual([]);
  });

  it('is told apart from a page that was fixed', () => {
    expect(own('fixed').find(({ ruleId }) => ruleId === 'images-alt-present')).toMatchObject({ resolved: 1, noPageNow: 0 });
    const { notices, categoryDeltas } = compared('fixed');
    expect(notices.some(({ code }) => code === 'no-page-now')).toBe(false);
    expect(categoryDeltas.find(({ categoryId }) => categoryId === 'images')).toMatchObject({ delta: expect.any(Number) });
    expect(categoryDeltas.some(({ gainNotFixed }) => gainNotFixed)).toBe(false);
  });

  it('leaves a gain its colour where one of its issues was fixed on another page', () => {
    const images = (to: Id) => compared(to, 'crawl page').categoryDeltas.find(({ categoryId }) => categoryId === 'images')!;
    expect(own('crawl mixed', 'crawl page').find(({ ruleId }) => ruleId === 'images-alt-present')).toMatchObject({ before: 2, resolved: 1, noPageNow: 1 });
    expect(images('crawl mixed').delta).toBeGreaterThan(0);
    expect(images('crawl mixed').gainNotFixed).toBeUndefined();
    expect(images('crawl error')).toMatchObject({ gainNotFixed: true });
  });

  it('gives the reason on the page itself', () => {
    const found = comparePage(getAuditsDatabase(), ids.error, ids.page, page)!;
    expect(found.issues.find(({ ruleId }) => ruleId === 'images-alt-present')).toMatchObject({ change: 'not-measured-now', after: null, afterMessage: expect.stringContaining('shows an error') });
  });

  it('fails the gate for new issues as before, and says the same in the terminal and in JSON', async () => {
    const { text, exitCode } = await cli(ids.page, ids.error, { failOnNewIssues: true });
    expect(exitCode).toBe(1);
    expect(text).toContain('no longer checked, and not fixed');
    expect(text).not.toContain('Improved (');
    expect(text).toContain('Not seen this time, not fixed');
    expect(text).toContain('* Nothing of it was fixed');
    const json = JSON.parse((await cli(ids.page, ids.error, { json: true })).text);
    expect(json.changes.issues).toEqual(JSON.parse(JSON.stringify(changes('error').issues)));
    expect(json.changes.noPage).toEqual(changes('error').noPage);
    expect(json.notices.map(({ code }: { code: string }) => code)).toContain('no-page-now');
    expect((await cli(ids.fixed, ids.page, { failOnNewIssues: true })).exitCode).toBe(1);
    expect((await cli(ids.page, ids.fixed, { failOnNewIssues: true })).exitCode).toBe(0);
  });

  it('says the same over MCP and in the CSV', async () => {
    const [near, far] = InMemoryTransport.createLinkedPair();
    const mcp = createMcpServer({ allowPrivate: false, allowHosts: [] });
    const client = new Client({ name: 'test', version: '1' });
    await Promise.all([mcp.connect(far), client.connect(near)]);
    const answer = (await client.callTool({ name: 'compare_audits', arguments: { a: ids.error, b: ids.page, ruleId: 'images-alt-present' } })) as { content: Array<{ text: string }> };
    await client.close();
    const said = JSON.parse(answer.content[0]!.text);
    expect(said.changes.issues[0]).toMatchObject({ resolved: 0, noPageNow: 1 });
    expect(said.changes.noPage).toMatchObject({ pages: 1 });
    expect(said.notices.map(({ code }: { code: string }) => code)).toContain('no-page-now');
    const db = getAuditsDatabase();
    const [head, ...rows] = [...comparisonCsv(db, pairOf(db, ids.error, ids.page)!, 'issues')].join('').trim().split(/\r?\n/);
    expect(head).toMatch(/No longer checked \(the address shows no page now\)$/);
    expect(rows.find((line) => line.includes('images-alt-present'))).toMatch(/,1$/);
  });
});

describe('a better score of a category', () => {
  const SITE = 'https://lamps.test/';
  const urls = [`${SITE}a`, `${SITE}b`];
  const gone = { statusCode: 404, firstStatus: 404 };
  /** What the checks said on the two pages, before and after the first of them answers 404 */
  const images = (before: Record<string, PageOutcome[]>, after: Record<string, PageOutcome[]>) => {
    const db = getAuditsDatabase();
    const save = (rules: Record<string, PageOutcome[]>, answers404: boolean) =>
      saveAuditToDatabase(makeAuditResult(SITE, { images: rules }), { db, pages: urls.map((url, i) => ({ ...pageRecord(i, url), ...(answers404 && i === 0 && gone) })) }).auditId;
    const was = save(before, false);
    return compareStored(db, save(after, true), was)!.categoryDeltas[0]!;
  };
  const on = (page: 0 | 1, status: PageOutcome['status'], more: Partial<PageOutcome> = {}): PageOutcome => ({ pageUrl: urls[page]!, status, ...more });
  const lost = { 'images-alt-present': [on(0, 'fail'), on(1, 'pass')] };
  const left = { 'images-alt-present': [on(1, 'pass')] };

  it('is no fix where the page with the issue answers 404 now', () => {
    const row = images(lost, left);
    expect(row.delta).toBeGreaterThan(0);
    expect(row.gainNotFixed).toBe(true);
  });

  it('is one where an issue elsewhere was resolved, or only warns now', () => {
    for (const status of ['pass', 'warn'] as const) {
      const row = images({ ...lost, 'images-dimensions': [on(0, 'pass'), on(1, 'fail')] }, { ...left, 'images-dimensions': [on(1, status)] });
      expect(row.delta).toBeGreaterThan(0);
      expect(row.gainNotFixed, status).toBeUndefined();
    }
  });

  it('is none for a check that does not count in the score', () => {
    const advisory = { advisory: true } as const;
    const row = images({ ...lost, 'images-dimensions': [on(0, 'pass', advisory), on(1, 'fail', advisory)] }, { ...left, 'images-dimensions': [on(1, 'pass', advisory)] });
    expect(row.gainNotFixed).toBe(true);
  });
});
