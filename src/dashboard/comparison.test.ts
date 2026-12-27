/**
 * A small site crawled twice with known edits in between: the comparison lists
 * those edits and nothing else, calls no page that went away fixed, and says
 * the same thing on the command line and over HTTP.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parse } from 'csv-parse/sync';
import { join } from 'node:path';
import '../rules/loader.js';
import { Auditor } from '../audit/auditor.js';
import { runCompare, type CompareOptions } from '../commands/compare.js';
import { AuditWriter } from '../storage/audit-writer.js';
import { closeAuditsDatabase, getAuditsDatabase } from '../storage/index.js';
import type { PageChange } from '../storage/audits-db/crawl-diff-model.js';
import { makeAuditResult, simpleSpec } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { createReadRoutes } from './api.js';
import { projectSettings } from './project-settings.js';
import { DEFAULT_CAPABILITIES } from './audit-session.js';
import { compareChangedPages, compareChanges, comparePage, compareStored } from './comparison.js';
import type { CrawlChanges } from './contract.js';
import { createServer } from './server.js';

const NAMES = ['title', 'description', 'h1', 'canonical', 'noindex', 'gone404', 'redirect', 'nositemap', 'text', 'dropped', 'same1', 'same2'];
const para = (n: string) =>
  `<p>Widgets are small mechanical parts used on assembly lines, and section ${n} explains how engineers choose materials, test tolerances and ship orders on time.</p>`;

let site: http.Server;
let base: string;
let second = false;

const listed = () => ['', ...NAMES.filter((name) => !second || name !== 'dropped'), ...(second ? ['added'] : [])];

function pageHtml(name: string): string {
  const edited = (what: string) => second && name === what;
  const title = edited('title') ? 'A different title for this page' : `Acme ${name || 'home'} page about widgets`;
  const description = edited('description') ? 'Another description of what is on this page.' : `Acme ${name || 'home'}: how we make widgets, from the people who build them.`;
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>` +
    // Left out on the page that goes away: an issue that must not read as fixed
    (name === 'dropped' ? '' : `<meta name="description" content="${description}">`) +
    `<link rel="canonical" href="${base}${edited('canonical') ? 'same1' : name}">${edited('noindex') ? '<meta name="robots" content="noindex">' : ''}</head>` +
    `<body><nav>${listed().map((to) => `<a href="/${to}">${to || 'home'}</a>`).join(' ')}</nav><main><h1>${edited('h1') ? 'Another heading' : `Acme ${name || 'home'}`}</h1>` +
    `${[1, 2, 3, 4].map((n) => para(`${name}${n}`)).join('')}${edited('text') ? para('extra') : ''}</main></body></html>`
  );
}

function answer(req: http.IncomingMessage, res: http.ServerResponse) {
  const path = new URL(req.url ?? '/', base).pathname.slice(1);
  const send = (status: number, type: string, body: string, headers = {}) => void res.writeHead(status, { 'content-type': type, ...headers }).end(body);
  if (path === 'robots.txt') return send(200, 'text/plain', `User-agent: *\nDisallow: /private\n${second ? 'Disallow: /tmp\n' : ''}\nSitemap: ${base}sitemap.xml\n`);
  if (path === 'sitemap.xml') {
    const urls = listed().filter((name) => !(second && name === 'nositemap'));
    return send(200, 'application/xml', `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((name) => `<url><loc>${base}${name}</loc></url>`).join('')}</urlset>`);
  }
  if (second && path === 'redirect') return send(301, 'text/html', '', { location: '/same2' });
  if (listed().includes(path) && !(second && path === 'gone404')) return send(200, 'text/html; charset=utf-8', pageHtml(path));
  return send(404, 'text/html', '<!doctype html><html lang="en"><title>Not found</title><h1>Not found</h1></html>');
}

async function crawl(maxPages = 50): Promise<string> {
  const run = { crawl: true, maxPages, concurrency: 3, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 30_000 };
  const writer = AuditWriter.begin(base, { db: getAuditsDatabase(), run });
  const auditor = new Auditor({ perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false }, recorder: writer });
  const result = await auditor.auditWithCrawl(base, maxPages, 3);
  return writer.complete(result, { site: auditor.getSiteFiles() }).auditId;
}

const OPTIONS: CompareOptions = { json: true, trend: false, failOnRegression: false };
/** What `seomator compare` prints, and its exit code */
async function cli(target: string | undefined, options: Partial<CompareOptions> = {}): Promise<{ text: string; exitCode: number }> {
  const lines: string[] = [];
  const spies = (['log', 'error'] as const).map((name) => vi.spyOn(console, name).mockImplementation((...args: unknown[]) => void lines.push(args.join(' '))));
  try {
    await runCompare(target, { ...OPTIONS, ...options });
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
  const exitCode = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return { text: lines.join('\n'), exitCode };
}
const cliJson = async (options: Partial<CompareOptions> = {}) => JSON.parse((await cli('127.0.0.1', options)).text);

let home: string;
let previousHome: string | undefined;
let api: http.Server;
let first: string;
let after: string;

async function get(path: string): Promise<{ status: number; body: any }> {
  const { port } = api.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { 'X-SEOmator-Token': 'token-for-tests' } });
  return { status: response.status, body: await response.json() };
}

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-comparison-'));
  previousHome = process.env['SEOMATOR_HOME'];
  process.env['SEOMATOR_HOME'] = home;
  site = http.createServer(answer);
  await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  first = await crawl();
  second = true;
  after = await crawl();
  const routes = createReadRoutes({ db: getAuditsDatabase, capabilities: DEFAULT_CAPABILITIES, startedAt: 0, invocation: 'global', projectSettings: () => projectSettings(), routes: () => [] });
  api = createServer({ routes, token: 'token-for-tests' }).server;
  await new Promise<void>((done) => api.listen(0, '127.0.0.1', done));
}, 60_000);

afterAll(() => {
  site?.close();
  api?.close();
  closeAuditsDatabase();
  if (previousHome === undefined) delete process.env['SEOMATOR_HOME'];
  else process.env['SEOMATOR_HOME'] = previousHome;
  rmSync(home, { recursive: true, force: true });
});

const path = (page: { url: string }) => page.url.slice(base.length);

describe('a site crawled before and after known edits', () => {
  it('lists each edit on its page, and no other', () => {
    const { pages } = compareChangedPages(getAuditsDatabase(), after, first, { limit: -1 })!;
    const own = (page: PageChange) => page.kinds.filter((kind) => !kind.startsWith('issues-'));
    expect(Object.fromEntries(pages.filter((page) => own(page).length > 0).map((page) => [path(page), own(page)]))).toEqual({
      title: ['title'],
      description: ['description'],
      h1: ['h1', 'content'],
      canonical: ['indexability', 'canonical'],
      noindex: ['indexability'],
      gone404: ['gone', 'status'],
      redirect: ['gone', 'status', 'redirect'],
      nositemap: ['sitemap'],
      text: ['words', 'content'],
      dropped: ['not-seen'],
      added: ['new'],
    });
    const facts = (name: string) => pages.find((page) => path(page) === name)!.facts.map(({ fact, before, after: now }) => [fact, before, now]);
    expect(facts('title')).toEqual([['title', 'Acme title page about widgets', 'A different title for this page']]);
    expect(facts('canonical')).toEqual([
      ['indexability', 'indexable', 'canonicalised'],
      ['canonical', `${base}canonical`, `${base}same1`],
    ]);
    expect(facts('gone404')).toEqual([['status', 200, 404]]);
    expect(facts('redirect')).toEqual([['status', 200, 301], ['redirect', null, `${base}same2`]]);
    expect(facts('nositemap')).toEqual([['sitemap', 'yes', 'no']]);
    expect(pages.find((page) => path(page) === 'noindex')!.facts[0]!.afterReason).toContain('noindex');
  });

  it('compares robots.txt line by line and the sitemap URL by URL', () => {
    const { site: files } = compareChanges(getAuditsDatabase(), after, first)!;
    expect(files.robots).toMatchObject({ state: 'changed', linesAdded: 1, linesRemoved: 0 });
    expect(files.robots.lines.filter((line) => line.kind !== 'same')).toEqual([{ kind: 'added', text: 'Disallow: /tmp', before: null, after: 3 }]);
    expect(files.sitemap).toMatchObject({
      state: 'compared', before: 13, after: 12,
      added: { total: 1, urls: [`${base}added`] },
      removed: { total: 2, urls: [`${base}nositemap`, `${base}dropped`] },
    });
  });

  it('calls nothing fixed on a page that went away', () => {
    const { issues } = compareChanges(getAuditsDatabase(), after, first)!;
    // The page without a description was not crawled again. Another one broke:
    // its 404 has no description either, and that is not said of an error page
    expect(issues.find((rule) => rule.ruleId === 'core-description-present')).toMatchObject({
      before: 1, after: 0, resolved: 0, onUnseenPages: 1, appeared: 0, onBrokenPages: 0,
    });
    for (const rule of issues) {
      expect(rule.after, rule.ruleId).toBe(rule.stayed + rule.appeared + rule.onNewPages + rule.onBrokenPages + rule.newlyMeasured);
      expect(rule.before, rule.ruleId).toBe(rule.stayed + rule.resolved + rule.onGonePages + rule.onErrorPages + rule.onUnseenPages + rule.notMeasuredNow);
    }
    const { pages } = compareChangedPages(getAuditsDatabase(), after, first, { kinds: ['gone', 'not-seen'], limit: -1 })!;
    expect(pages.map(path).sort()).toEqual(['dropped', 'gone404', 'redirect']);
    for (const page of pages) expect(page.issues.filter((issue) => issue.change === 'resolved'), page.url).toEqual([]);
  });

  it('has a view of one page with what changed, what did not and what cannot be compared', () => {
    const view = comparePage(getAuditsDatabase(), after, first, `${base}gone404`)!;
    const state = (fact: string) => view.facts.find((row) => row.fact === fact)!.state;
    expect([state('status'), state('sitemap'), state('title')]).toEqual(['changed', 'same', 'not-compared']);
    expect(view).toMatchObject({ before: { statusCode: 200 }, after: { statusCode: 404 }, contentEdited: null });
    expect(view.before!.pageId).toBeTypeOf('number');
    expect(comparePage(getAuditsDatabase(), after, first, `${base}never`)).toBeNull();
  });
});

describe('one answer on every surface', () => {
  it('the CLI prints what the API returns', async () => {
    const printed = await cliJson();
    const { body: changes } = await get(`/api/audits/${after}/compare/changes?urls=50000`);
    expect(printed.changes).toEqual(changes);
    const { body: pages } = await get(`/api/audits/${after}/compare/pages?limit=200`);
    expect(printed.pages).toEqual(pages);
    expect(printed.pages.pages.map((page: PageChange) => page.url)).toContain(`${base}title`);
    // A page at a time is the same list
    const parts: PageChange[] = [];
    for (let offset = 0; offset < pages.total; offset += 4) parts.push(...(await get(`/api/audits/${after}/compare/pages?limit=4&offset=${offset}`)).body.pages);
    expect(parts).toEqual(pages.pages);

    const { body: comparison } = await get(`/api/audits/${after}/compare`);
    for (const key of ['scoreDelta', 'comparable', 'runDifferences', 'categoryDeltas', 'notices']) expect(printed[key], key).toEqual(comparison[key]);
    for (const key of ['regressed', 'improved', 'added', 'removed']) expect(printed[key], key).toEqual(comparison.rules[key]);
  });

  it('with the same filters, and for one page', async () => {
    const kind = await cliJson({ changed: 'title,canonical' });
    expect(kind.pages.pages.map(path)).toEqual(['title', 'canonical']);
    expect(kind.pages).toEqual((await get(`/api/audits/${after}/compare/pages?against=${first}&kind=title,canonical`)).body);
    const rule = await cliJson({ rule: 'core-description-present' });
    expect(rule.pages.pages.map(path).sort()).toEqual(['dropped']);
    expect(rule.pages).toEqual((await get(`/api/audits/${after}/compare/pages?rule=core-description-present`)).body);
    const page = await cliJson({ page: `${base}canonical` });
    expect(page.page).toEqual((await get(`/api/audits/${after}/compare/page?url=${encodeURIComponent(`${base}canonical`)}`)).body);
  });

  it('leaves a kind of change out when asked, and exports the same rows as CSV', async () => {
    const { body: all } = await get(`/api/audits/${after}/compare/pages?limit=200`);
    const { body: fewer } = await get(`/api/audits/${after}/compare/pages?limit=200&not=new`);
    expect(all.pages.map(path)).toContain('added');
    expect(fewer.pages).toEqual(all.pages.filter((page: PageChange) => !page.kinds.includes('new')));
    expect(await get(`/api/audits/${after}/compare/pages?not=colour`)).toMatchObject({ status: 400, body: { error: { code: 'invalid-option' } } });

    // Or it is listed after the rest, and all of it is still there
    const { body: last } = await get(`/api/audits/${after}/compare/pages?limit=200&last=new`);
    const isNew = (page: PageChange) => page.kinds.includes('new');
    expect(last.pages).toEqual([...all.pages.filter((page: PageChange) => !isNew(page)), ...all.pages.filter(isNew)]);
    expect(last.pages).not.toEqual(all.pages);
    expect((await get(`/api/audits/${after}/compare/pages?last=colour`)).status).toBe(400);

    const csv = async (query: string) => {
      const { port } = api.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/api/audits/${after}/compare/csv${query}`, { headers: { 'X-SEOmator-Token': 'token-for-tests' } });
      return { status: response.status, name: response.headers.get('content-disposition'), rows: response.ok ? (parse(await response.text(), { bom: true, columns: true, delimiter: query.includes('semicolon') ? ';' : ',' }) as Array<Record<string, string>>) : [] };
    };
    const pages = await csv('?rows=pages&not=new&delimiter=semicolon');
    expect((await csv('?rows=pages&last=new')).rows.map((row) => row['URL'])).toEqual(last.pages.map((page: PageChange) => page.url));
    expect(pages.name).toMatch(/changed-pages.*\.csv/);
    expect(pages.rows.map((row) => row['URL'])).toEqual(fewer.pages.map((page: PageChange) => page.url));
    expect(pages.rows.find((row) => row['URL'] === `${base}title`)?.['What changed']).toContain('A different title for this page');
    const { body: changes } = await get(`/api/audits/${after}/compare/changes`);
    const issues = await csv('?rows=issues');
    const moved = (changes as CrawlChanges).issues.filter((rule) => rule.before !== rule.stayed || rule.after !== rule.stayed || rule.worse + rule.lighter > 0);
    expect(issues.rows.map((row) => row['Rule id']).sort()).toEqual(moved.map((rule) => rule.ruleId).sort());
    expect((await csv('?rows=colours')).status).toBe(400);
  });

  it('says how many audits there are, not how many it listed', async () => {
    const { body } = await get('/api/audits?status=all&limit=1');
    expect(body).toHaveLength(1);
    expect((await get('/api/audit-count')).body.total).toBeGreaterThanOrEqual(2);
    expect((await get('/api/audit-count?domain=never.test')).body).toEqual({ total: 0 });
  });

  it('takes any two audits, in either order', async () => {
    const back = await cliJson({ from: after, to: first });
    expect([back.previous.auditId, back.current.auditId]).toEqual([after, first]);
    expect(back.notices.map((notice: { code: string }) => notice.code)).toContain('reversed');
    expect(back.pages.pages.find((page: PageChange) => path(page) === 'dropped').kinds).toEqual(['new']);
    expect((await get(`/api/audits/${first}/compare/changes?against=${after}&urls=50000`)).body).toEqual(back.changes);
  });

  it('refuses what it cannot read, by name', async () => {
    expect(await get(`/api/audits/${after}/compare/pages?kind=colour`)).toMatchObject({ status: 400, body: { error: { code: 'invalid-option' } } });
    expect(await get(`/api/audits/${after}/compare/pages?issue=vanished`)).toMatchObject({ status: 400 });
    expect(await get(`/api/audits/${after}/compare/page`)).toMatchObject({ status: 400 });
    expect(await get(`/api/audits/${after}/compare/page?url=${base}never`)).toMatchObject({ status: 404 });
    expect(await get(`/api/audits/${after}/compare/changes?against=2020-01-01-aaaaaa`)).toMatchObject({ status: 404 });
    // A site's first audit: an answer, not an error
    expect(await get(`/api/audits/${first}/compare/changes`)).toEqual({ status: 200, body: null });
    for (const options of [{ changed: 'colour' }, { limit: 'many' }, { from: '2020-01-01-aaaaaa' }, { page: `${base}never` }]) {
      const { text, exitCode } = await cli('127.0.0.1', options);
      expect(exitCode).toBe(2);
      expect(JSON.parse(text).code).toMatch(/invalid-option|audit-not-found|page-not-found/);
    }
  });

  it('exits 1 for new issues only when asked to', async () => {
    expect((await cli('127.0.0.1')).exitCode).toBe(0);
    expect((await cli('127.0.0.1', { failOnNewIssues: true })).exitCode).toBe(1);
    expect((await cli('127.0.0.1', { failOnRegression: true })).exitCode).toBe(1);
  });

  it('prints it for a reader too', async () => {
    const { text } = await cli('127.0.0.1', { json: false, limit: '50' });
    expect(text).toContain('Pages that changed (');
    expect(text).toContain(`${base}dropped`);
    expect(text).toMatch(/Disallow: \/tmp/);
    expect((await cli('127.0.0.1', { json: false, page: `${base}title` })).text).toContain('A different title for this page');
  });
});

describe('audits that are not alike', () => {
  const settle: Array<() => void> = [];
  afterEach(() => settle.splice(0).forEach((undo) => undo()));

  it('refuses an interrupted audit unless told to go on, and then says what it is', async () => {
    // The command closes the database it opened, so it is asked for each time
    const set = (status: string) => getAuditsDatabase().getDb().prepare('UPDATE audits SET status = ? WHERE audit_id = ?').run(status, first);
    settle.push(() => void set('completed'));
    set('interrupted');
    const refused = await cli('127.0.0.1', { from: first, to: after });
    expect(refused.exitCode).toBe(2);
    expect(JSON.parse(refused.text).code).toBe('audit-not-complete');
    // --against took any audit before, and still does
    for (const options of [{ from: first, to: after, allowPartial: true }, { against: first }]) {
      const told = await cliJson(options);
      expect(told.comparable).toBe(false);
      expect(told.notices).toContainEqual(expect.objectContaining({ code: 'partial', material: true }));
    }
    expect(compareStored(getAuditsDatabase(), after, first)!.notices.map((notice) => notice.code)).toContain('partial');
  });

  it('does not call a crawl stopped early a change of scoring model', () => {
    // A crawl the CLI stopped keeps the options it started with, without these
    const db = getAuditsDatabase().getDb();
    const stored = db.prepare('SELECT run_json FROM audits WHERE audit_id = ?').get(first) as { run_json: string };
    const set = (status: string, run: string) => db.prepare('UPDATE audits SET status = ?, run_json = ? WHERE audit_id = ?').run(status, run, first);
    const { scoringVersion: _model, enableRules: _enabled, disableRules: _disabled, checkSitemapUrls: _checked, crawlSitemapUrls: _crawled, ...started } = JSON.parse(stored.run_json);
    try {
      set('interrupted', JSON.stringify(started));
      const told = compareStored(getAuditsDatabase(), after, first)!;
      expect(told.scoringModelChanged).toBe(false);
      expect(told.runDifferences).toEqual([]);
      // A finished audit without one is an old audit, and stays unrecorded
      set('completed', JSON.stringify(started));
      expect(compareStored(getAuditsDatabase(), after, first)!.scoringModelChanged).toBe(true);
    } finally {
      set('completed', stored.run_json);
    }
  });

  it('says that a page limit left URLs out', async () => {
    const small = await crawl(5);
    settle.push(() => void getAuditsDatabase().deleteAudit(small));
    const { notices } = compareStored(getAuditsDatabase(), small, after)!;
    expect(notices.map((notice) => notice.code)).toContain('page-limit');
    const { pages } = compareChanges(getAuditsDatabase(), small, after)!;
    expect(pages.kinds['not-seen']).toBeGreaterThan(0);
    expect(pages.kinds.gone).toBe(0);
  }, 30_000);
});

describe('audits stored by 8.1.0', () => {
  it('compares their issues and says what they do not have', async () => {
    const { AuditsDatabase } = await import('../storage/audits-db/index.js');
    const file = join(home, 'old.db');
    writeFileSync(file, gunzipSync(readFileSync(new URL('../storage/audits-db/fixtures/audits-8.1.0.db.gz', import.meta.url))));
    expect(existsSync(file)).toBe(true);
    const db = AuditsDatabase.open(file);
    try {
      const [now, was] = ['2026-12-25-43351b', '2026-12-25-03ebe3'];
      const changes: CrawlChanges = compareChanges(db, now, was)!;
      expect(changes.pageFacts).toBe(false);
      expect(changes.site).toMatchObject({ robots: { state: 'not-compared' }, sitemap: { state: 'not-compared' } });
      expect(changes.issues.length).toBeGreaterThan(0);
      const notice = compareStored(db, now, was)!.notices.find((n) => n.code === 'no-page-data')!;
      expect(notice.message).toMatch(/Neither audit has page data stored \(SEOmator 8\.1\.0 did not keep it\)/);
      const { pages } = compareChangedPages(db, now, was, { limit: -1, unchanged: true })!;
      expect(pages.every((page) => page.facts.length === 0 && page.metrics.length === 0)).toBe(true);
      // Against a new audit too
      const { auditId } = saveAuditToDatabase(makeAuditResult('http://127.0.0.1:8851/', simpleSpec('http://127.0.0.1:8851/')), { db });
      expect(compareChanges(db, auditId, now)!.pageFacts).toBe(false);
      expect(compareStored(db, auditId, now)!.notices.map((n) => n.code)).toContain('no-page-data');
    } finally {
      db.close();
    }
  });
});
