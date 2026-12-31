/**
 * A crawl stored while it runs: the same audit as one stored at its end, and
 * a readable one when the end never comes.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { load } from 'cheerio';
import '../rules/loader.js';
import { countLiveResult } from '../dashboard/counts.js';
import { RenderTimeLimitError } from '../render/time-limit.js';
import type { PlaywrightFetchResult } from '../crawler/playwright-fetcher.js';
import { Auditor } from '../audit/auditor.js';
import { getAuditDetail, listAudits } from '../dashboard/queries.js';
import { listAuditLinks, listBrokenLinks } from '../dashboard/links.js';
import { getLinksState } from './audits-db/links.js';
import { bundleCli } from '../testing/test-bundle.js';
import { AuditsDatabase } from './audits-db/index.js';
import { tempDatabase } from './audits-db/test-fixtures.js';
import { AuditWriter } from './audit-writer.js';
import { findInterrupted, pruneJournals, RunJournal } from './run-journal.js';
import type { PageAnswers } from '../pages/page-answers.js';
import { saveAuditToDatabase } from './save-audit.js';
import { SCORING_VERSION } from '../scoring/scoring.js';
import type { AuditRunOptions } from '../types.js';

const PAGES = 24;
let server: http.Server;
let base: string;
/** Milliseconds each page takes to answer */
let delay = 0;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const match = /^\/(?:p\/(\d+))?$/.exec(req.url ?? '');
    if (!match || Number(match[1] ?? 0) >= PAGES) return void res.writeHead(404, { 'content-type': 'text/html' }).end('<!doctype html><title>x</title>');
    const n = Number(match[1] ?? 0);
    const links = Array.from({ length: PAGES }, (_, i) => `<a href="/p/${i}">Page ${i}</a>`).join(' ');
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        `<!doctype html><html lang="en"><head><title>${n % 5 === 0 ? 'Shared title' : `Page ${n}`}</title></head>` +
          `<body><main><h1>Page ${n}</h1><p>${`Words of page ${n}. `.repeat(30)}</p>${links}</main></body></html>`
      );
    }, delay);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => server?.close());

const cleanups: Array<() => void> = [];
afterEach(() => {
  delay = 0;
  vi.restoreAllMocks();
  cleanups.splice(0).forEach((cleanup) => cleanup());
});

function open() {
  const t = tempDatabase();
  cleanups.push(t.cleanup);
  return t;
}

/** A page fetched by the crawl, not one asked for as Markdown or for its status by a rule */
const isPageRequest = (req: http.IncomingMessage) =>
  req.method === 'GET' && /^\/(p\/\d+)?$/.test(req.url ?? '') && String(req.headers.accept).startsWith('text/html');

const options = { perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false } } as const;

/** What a stored audit says, without its ids and times, and what changed since the one before it */
function readable(db: AuditsDatabase, auditId: string) {
  const { audit, result, ruleMetadata } = getAuditDetail(db, auditId)!;
  const { id: _i, auditId: _a, startedAt: _s, completedAt: _c, change: _d, scoringModelChanged: _m, coverageDiffers: _v, ...row } = audit;
  const { timestamp: _t, extras: _e, origin: _o, ...rest } = result;
  const pages = db.listPages(audit.id, { limit: -1 }).pages.map(({ id, auditId: _, ...page }) => ({
    page,
    findings: db.getPageFindings(id),
    metrics: { ...db.getPageMetrics(id), response_ms: 0 },
  }));
  const links = pages.flatMap(({ page }) => listAuditLinks(db, auditId, page.url, { direction: 'out', self: true, limit: -1 })!.rows);
  return { row, rest, ruleMetadata, pages, links, state: getLinksState(db.getDb(), audit.id) };
}

describe('the rules a crawl was asked for', () => {
  const run = { crawl: true, categories: ['core', 'links'], disableRules: ['links-depth'] } as unknown as AuditRunOptions;
  const asked = (db: AuditsDatabase, auditId: string) => db.getAudit(auditId)!.askedRules;

  it('are recorded with its first pages, and gone once it is complete', async () => {
    const { db } = open();
    const writer = AuditWriter.begin(base, { db, run });
    expect(asked(db, writer.auditId)).toBeNull();
    const seen: Array<string[] | null> = [];
    const auditor = new Auditor({ ...options, categories: ['core', 'links'], recorder: writer, onPageComplete: () => (writer.flush(), seen.push(asked(db, writer.auditId))) });
    const result = await auditor.auditWithCrawl(base, 5, 1);
    expect(seen[0]).toContain('links-broken-internal');
    expect(seen[0]).not.toContain('links-depth');
    expect(seen[0]!.every((id) => /^(?:core|links)-/.test(id))).toBe(true);
    expect(db.getAudit(writer.auditId)!.run).toEqual(run);
    const { auditId } = writer.complete(result);
    expect(asked(db, auditId)).toBeNull();
    expect(db.getAudit(auditId)!.run).toMatchObject(run);
  });

  it('count what an interrupted one did not run', async () => {
    const { db } = open();
    const writer = AuditWriter.begin(base, { db, run });
    let ids: string[] = [];
    const auditor = new Auditor({ ...options, categories: ['core', 'links'], recorder: writer, onPageComplete: () => (writer.flush(), (ids = asked(db, writer.auditId)!)) });
    await auditor.auditWithCrawl(base, 5, 1);
    writer.interrupt(true);
    const { interrupted } = getAuditDetail(db, writer.auditId)!.result;
    expect(ids.length).toBeGreaterThan(20);
    expect(interrupted!.rulesAsked).toBe(ids.length);
  });
});

describe('storing a crawl while it runs', () => {
  it('ends as the audit a save at the end would have stored', async () => {
    const { db } = open();
    const writer = AuditWriter.begin(base, { db });
    expect(db.getAudit(writer.auditId)).toMatchObject({ status: 'running' });
    const onDisk: number[] = [];
    const auditor = new Auditor({
      ...options,
      recorder: writer,
      keepLinks: true,
      // Pages reach the disk as they are scored, not when the run ends
      onPageComplete: () => {
        writer.flush();
        onDisk.push(db.listPages(1).total);
      },
    });
    const result = await auditor.auditWithCrawl(base, PAGES, 3);
    expect(onDisk[0]).toBeGreaterThan(0);
    expect(onDisk.at(-1)).toBe(PAGES);
    const written = writer.complete(result);
    const whole = saveAuditToDatabase(result, { db, pages: auditor.getPageRecords(), links: auditor.getPageLinks() });

    expect(db.getAudit(written.auditId)!.status).toBe('completed');
    expect(readable(db, written.auditId)).toEqual(readable(db, whole.auditId));
    expect(readable(db, written.auditId)).toMatchObject({ state: 'complete', links: { length: PAGES * PAGES } });
    // and the stored audit says what the run said
    const stored = getAuditDetail(db, written.auditId)!.result;
    expect(stored.overallScore).toBe(result.overallScore);
    for (const category of result.categoryResults) {
      const { score, passCount, warnCount, failCount, notMeasuredCount } = category;
      expect(stored.categoryResults.find((c) => c.categoryId === category.categoryId)).toMatchObject({ score, passCount, warnCount, failCount, notMeasuredCount });
    }
    expect(db.getPageByUrl(written.id, `${base}p/3`)).toMatchObject({
      statusCode: 200, title: 'Page 3', h1: 'Page 3', depth: 1, inlinks: PAGES - 1, indexability: 'indexable', lang: 'en',
    });
  }, 60_000);

  it('lists the passes of a crawl when asked, and stores the same rows either way', async () => {
    const { db } = open();
    const run = async (includePassed: boolean) => {
      const writer = AuditWriter.begin(base, { db });
      const result = await new Auditor({ ...options, recorder: writer, includePassed }).auditWithCrawl(base, PAGES, 1);
      return { result, saved: writer.complete(result) };
    };
    const lean = await run(false);
    const full = await run(true);
    const rows = full.result.categoryResults.flatMap((c) => c.results);
    expect(rows.length).toBe(countLiveResult(full.result).evaluations.total);
    expect(countLiveResult(full.result)).toEqual(countLiveResult(lean.result));
    expect(db.getResultCounts(full.saved.id)).toEqual(db.getResultCounts(lean.saved.id));
    expect(db.getAllResults(full.saved.id).length).toBe(db.getAllResults(lean.saved.id).length);
  }, 60_000);

  it('keeps a measured number whether its check passed or not, and why one is missing', async () => {
    const { db } = open();
    const run = async (render?: () => Promise<PlaywrightFetchResult>) => {
      const writer = AuditWriter.begin(base, { db });
      const auditor = new Auditor({ ...options, categories: ['core', 'perf'], recorder: writer, measureCwv: render !== undefined, ...(render && { browserFetcher: render }) });
      const result = await auditor.auditWithCrawl(base, 4, 2);
      const saved = writer.complete(result);
      // The other way to store the same run gives the same numbers
      const whole = saveAuditToDatabase(result, { db, pages: auditor.getPageRecords() });
      const [one, other] = [db.getPageByUrl(saved.id, `${base}p/1`)!, db.getPageByUrl(whole.id, `${base}p/1`)!];
      expect(db.getPageMetrics(other.id)).toEqual(db.getPageMetrics(one.id));
      expect(other.render).toBe(one.render);
      return { result, id: saved.id, page: one, metrics: db.getPageMetrics(one.id) };
    };
    const vitals = (lcp: number) => async () => ({ html: '<!doctype html><title>x</title><h1>x</h1>', cwv: { lcp, cls: 0, fcp: 800.25, tbt: 0 } }) as unknown as PlaywrightFetchResult;

    const fast = await run(vitals(1200));
    const slower = await run(vitals(2400));
    const lcp = fast.result.categoryResults.flatMap((c) => c.rules!).find((r) => r.ruleId === 'cwv-lcp')!;
    expect(lcp).toMatchObject({ passed: 4, warned: 0, failed: 0 });
    expect(fast.page).toMatchObject({ render: 'done', lcpMs: 1200, cls: 0, fcpMs: 800.25, tbtMs: 0, inpMs: null, ttfbMs: null });
    expect(fast.metrics).toMatchObject({ title_length: 6, h1_count: 1, external_scripts: 0, lcp_ms: 1200 });
    expect(fast.page.domNodes).toBeGreaterThan(20);
    expect(db.getPageMetricChanges(slower.id, fast.id, { metrics: ['lcp_ms'] }).map((c) => [c.before, c.after])).toEqual(Array(4).fill([1200, 2400]));

    const none = { lcpMs: null, cls: null, inpMs: null, fcpMs: null, ttfbMs: null, tbtMs: null };
    const stopped = await run(async () => { throw new RenderTimeLimitError(60_000, 'reading the page'); });
    expect(stopped.page).toMatchObject({ render: 'time-limit', ...none });
    expect((await run()).page).toMatchObject({ render: 'off', ...none, domNodes: fast.page.domNodes });
  }, 60_000);

  it('keeps what a cancelled run scored, as an interrupted audit no list or comparison picks up', async () => {
    const { db } = open();
    delay = 30;
    const controller = new AbortController();
    const writer = AuditWriter.begin(base, { db });
    let recorded = 0;
    const recorder = {
      page: (...args: Parameters<AuditWriter['page']>) => {
        writer.page(...args);
        if (++recorded === 6) controller.abort();
      },
    };
    await expect(new Auditor({ ...options, recorder, signal: controller.signal }).auditWithCrawl(base, PAGES, 2)).rejects.toThrow();
    expect(writer.interrupt()).toBe(writer.auditId);

    const audit = db.getAudit(writer.auditId)!;
    expect(audit).toMatchObject({ status: 'interrupted', pagesAudited: recorded });
    expect(audit.overallScore).toBeGreaterThan(0);
    const detail = getAuditDetail(db, writer.auditId)!;
    expect(detail.result.warnings![0]).toContain(`interrupted after ${recorded} pages`);
    expect(detail.result.categoryResults.length).toBeGreaterThan(10);
    expect(listAudits(db)).toEqual([]);
    expect(listAudits(db, { status: 'all' })).toHaveLength(1);
    expect(db.getLatestAudit('127.0.0.1')).toBeNull();
    // Its links are there, and the list says they are not all of them
    const links = listAuditLinks(db, writer.auditId, `${base}p/1`)!;
    expect(links).toMatchObject({ stored: true, complete: false, notice: expect.stringContaining('was interrupted') });
    expect(links.total).toBe(recorded - 1);
    expect(links.rows[0]).toMatchObject({ target: { check: 'ok', status: 200, page: `${base}p/1` } });
  }, 60_000);

  it('leaves nothing of a run that scored no page', () => {
    const { db } = open();
    expect(AuditWriter.begin(base, { db }).interrupt()).toBeNull();
    expect(db.getAuditCount()).toBe(0);
  });

  it('keeps pages waiting while another process holds the write lock', async () => {
    const { db, file } = open();
    db.getDb().pragma('busy_timeout = 0');
    const writer = AuditWriter.begin(base, { db });
    const other = new Database(file);
    cleanups.push(() => other.close());
    other.exec('BEGIN IMMEDIATE');
    const result = await new Auditor({ ...options, recorder: writer }).auditWithCrawl(base, 12, 3);
    writer.flush();
    expect(db.listPages(1).total).toBe(0);
    other.exec('COMMIT');
    writer.complete(result);
    expect(db.listPages(1).total).toBe(12);
    expect(db.getResultCounts(1).total).toBe(db.getAudit(writer.auditId)!.totalRules);
  }, 60_000);

  it('stores the finished result whole when storing page by page failed', async () => {
    const { db } = open();
    const writer = AuditWriter.begin(base, { db });
    db.getDb().exec('ALTER TABLE audit_findings RENAME TO elsewhere');
    const auditor = new Auditor({ ...options, recorder: writer });
    const result = await auditor.auditWithCrawl(base, 12, 3);
    writer.flush();
    db.getDb().exec('ALTER TABLE elsewhere RENAME TO audit_findings');
    const saved = writer.complete(result, { pages: auditor.getPageRecords() });
    expect(db.getAuditCount()).toBe(1);
    expect(db.getAudit(saved.auditId)).toMatchObject({ status: 'completed', pagesAudited: 12 });
    expect(db.listPages(saved.id).total).toBe(12);
    expect(listBrokenLinks(db, saved.auditId)).toMatchObject({ stored: false, notice: expect.stringContaining('could not be written') });
  }, 60_000);
});

describe('what a crawl read about the site', () => {
  it('is stored with it: robots.txt, the sitemap, and where a redirect first pointed', async () => {
    const site = http.createServer((req, res) => {
      const send = (type: string, body: string) => void res.writeHead(200, { 'content-type': type }).end(body);
      const at = `http://${req.headers.host}`;
      if (req.url === '/robots.txt') return send('text/plain', `User-agent: *\nDisallow: /private\nSitemap: ${at}/sitemap.xml\n`);
      if (req.url === '/sitemap.xml') {
        const urls = ['/', '/new', '/never-linked'].map((path) => `<url><loc>${at}${path}</loc></url>`).join('');
        return send('application/xml', `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`);
      }
      if (req.url === '/old') return void res.writeHead(301, { location: '/middle' }).end();
      if (req.url === '/middle') return void res.writeHead(302, { location: '/new' }).end();
      if (req.url === '/' || req.url === '/new' || req.url === '/plain') return send('text/html', '<!doctype html><title>t</title><a href="/old">o</a><a href="/plain">p</a>');
      res.writeHead(404).end();
    });
    await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
    cleanups.push(() => site.close());
    const at = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
    const { db } = open();
    const writer = AuditWriter.begin(`${at}/`, { db });
    const auditor = new Auditor({ ...options, recorder: writer });
    const result = await auditor.auditWithCrawl(`${at}/`, 10, 1);
    const { id } = writer.complete(result, { pages: auditor.getPageRecords(), site: auditor.getSiteFiles() });

    expect(db.getSiteFiles(id)).toMatchObject({
      robots: { url: `${at}/robots.txt`, outcome: 'ok', status: 200, content: expect.stringContaining('Disallow: /private') },
      sitemap: { urls: [`${at}/`, `${at}/new`, `${at}/never-linked`], total: 3, truncated: false, complete: true, sources: [`${at}/sitemap.xml`] },
    });
    expect(db.getPageByUrl(id, `${at}/old`)).toMatchObject({
      firstStatus: 301, redirects: 2, redirectTarget: `${at}/middle`, finalUrl: `${at}/new`, statusCode: 200, inSitemap: false,
    });
    expect(db.getPageByUrl(id, `${at}/`)).toMatchObject({ redirects: 0, redirectTarget: null, inSitemap: true });
    expect(db.getPageByUrl(id, `${at}/plain`)).toMatchObject({ inSitemap: false });
  }, 60_000);
});

describe('a crawl continued after it was cut short', () => {
  /** Pages the crawl requested, in order */
  let asked: string[] = [];
  const listen = (req: http.IncomingMessage) => isPageRequest(req) && asked.push(req.url!);
  beforeAll(() => void server.on('request', listen));
  afterAll(() => void server.off('request', listen));

  /** Pages whose next requests get no answer, and how many */
  const silent = new Map<string, number>();

  /** Crawl, stopping once `stopAt` pages are fetched */
  async function run(writer: AuditWriter, journal: RunJournal, stopAt?: number, extra: object = {}) {
    const controller = new AbortController();
    let fetched = 0;
    const answers: PageAnswers = {
      has: (url) => journal.has(url),
      render: (url, load) => journal.render(url, load),
      page: async (url, load) => {
        const answer = await journal.page(url, async () => {
          const left = silent.get(new URL(url).pathname) ?? 0;
          if (left === 0) return load();
          silent.set(new URL(url).pathname, left - 1);
          throw new TypeError('fetch failed', { cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }) });
        });
        if (++fetched === stopAt) setTimeout(() => controller.abort(), 0);
        return answer;
      },
    };
    const auditor = new Auditor({ ...options, recorder: writer, answers, startedAt: journal.startedAt, signal: controller.signal, ...extra });
    // One request at a time, so that two runs meet the pages in the same order
    return auditor.auditWithCrawl(base, 16, 1);
  }

  it('asks for no page twice and ends as the crawl that was never cut short', async () => {
    const { db } = open();
    const first = AuditWriter.begin(base, { db });
    // Two interruptions: at 6 pages, then at 11
    let journal = RunJournal.create(db, first.auditId, { any: 'settings' })!;
    asked = [];
    await expect(run(first, journal, 6)).rejects.toThrow();
    first.interrupt(true);
    journal.close();
    for (const stopAt of [11, undefined]) {
      const found = findInterrupted(db, base)!;
      expect(found.auditId).toBe(first.auditId);
      journal = found.journal;
      expect(journal.settings).toEqual({ any: 'settings' });
      expect(journal.pages).toBeGreaterThanOrEqual(stopAt ? 6 : 11);
      const writer = AuditWriter.resume(found, { db })!;
      expect(db.getAudit(first.auditId)).toMatchObject({ status: 'running' });
      if (stopAt) {
        await expect(run(writer, journal, stopAt)).rejects.toThrow();
        writer.interrupt();
        journal.close();
      } else {
        writer.complete(await run(writer, journal));
        journal.remove();
      }
    }
    // A page in flight when a run was cut short has no answer: one, each time
    expect(new Set(asked).size).toBe(16);
    expect(asked.length).toBeLessThanOrEqual(16 + 2);
    expect(findInterrupted(db, base)).toBeNull();
    expect(readdirSync(join(dirname(db.path), 'runs'))).toEqual([]);

    const straight = AuditWriter.begin(base, { db });
    straight.complete(await new Auditor({ ...options, recorder: straight }).auditWithCrawl(base, 16, 1));
    const facts = (auditId: string) => {
      const { row, rest, pages, links, state } = readable(db, auditId);
      expect(links.length).toBe(16 * PAGES);
      // Everything but how long the site took, and the random URL of the soft-404 probe
      const all = JSON.stringify({ row, rest, pages, links, state })
        .replace(/nonexistent-page-\w+/g, 'nonexistent-page')
        .replace(/"response(?:TimeMs|Time|Ms)":\d+/g, '"response":0')
        .replace(/(response time is|first byte was) \d+ms/g, '$1');
      return JSON.parse(all) as unknown;
    };
    expect(facts(first.auditId)).toEqual(facts(straight.auditId));
  }, 60_000);

  it('keeps the pages it read again after a short break of the connection, in their places', async () => {
    const { db } = open();
    const first = AuditWriter.begin(base, { db });
    let journal = RunJournal.create(db, first.auditId, {})!;
    // Page 5 fails its second request too, so 6, 7 and 8 have theirs only after its last page
    for (const [path, times] of [['/p/5', 2], ['/p/6', 1], ['/p/7', 1], ['/p/8', 1]] as const) silent.set(path, times);
    asked = [];
    await expect(run(first, journal, 13)).rejects.toThrow();
    // Cut short once the first of them was read; the next may be on its way
    expect(asked.slice(11, 13)).toEqual(['/p/14', '/p/6']);
    // The connection is well when the crawl goes on
    silent.clear();
    first.interrupt(true);
    journal.close();

    const found = findInterrupted(db, base)!;
    journal = found.journal;
    const writer = AuditWriter.resume(found, { db })!;
    const { id } = writer.complete(await run(writer, journal));
    journal.remove();
    expect(db.listPages(id).total).toBe(16);

    // As a crawl whose connection never broke, page by page and rule by rule
    const straight = AuditWriter.begin(base, { db });
    straight.complete(await new Auditor({ ...options, recorder: straight }).auditWithCrawl(base, 16, 1));
    const facts = (auditId: string) =>
      JSON.stringify(readable(db, auditId))
        .replace(/nonexistent-page-\w+/g, 'nonexistent-page')
        .replace(/"response(?:TimeMs|Time|Ms)":\d+/g, '"response":0')
        .replace(/(response time is|first byte was) \d+ms/g, '$1');
    expect(JSON.parse(facts(first.auditId))).toEqual(JSON.parse(facts(straight.auditId)));
  }, 60_000);

  it('waits for no delay before a page it already has', async () => {
    const { db } = open();
    const writer = AuditWriter.begin(base, { db });
    const journal = RunJournal.create(db, writer.auditId, {})!;
    await expect(run(writer, journal, 14)).rejects.toThrow();
    writer.interrupt(true);
    journal.close();
    const found = findInterrupted(db, base)!;
    const missing = 16 - found.journal.pages;
    const started = Date.now();
    await run(AuditWriter.resume(found, { db })!, found.journal, undefined, { delayMs: 400, checkSitemapUrls: false });
    // The missing pages and robots.txt, sitemap: not sixteen delays
    expect(Date.now() - started).toBeLessThan(400 * (missing + 6));
  }, 60_000);

  it('is not removed when it is cut short again before it scored anything', () => {
    const { db } = open();
    const writer = AuditWriter.begin(base, { db });
    db.getDb().exec("UPDATE audits SET status = 'interrupted'");
    const row = db.getAudit(writer.auditId)!;
    const again = AuditWriter.resume(row, { db })!;
    expect(AuditWriter.resume(row, { db })).toBeNull();
    expect(again.interrupt()).toBe(writer.auditId);
    expect(db.getAudit(writer.auditId)).toMatchObject({ status: 'interrupted' });
  });

  it('does not share its row with the run it continues, should that one wake up', async () => {
    const { db } = open();
    const asleep = AuditWriter.begin(base, { db });
    const auditor = new Auditor({ ...options, recorder: asleep });
    const result = await auditor.auditWithCrawl(base, 8, 3);
    db.getDb().exec("UPDATE audits SET status = 'interrupted'");
    AuditWriter.resume(db.getAudit(asleep.auditId)!, { db });
    db.getDb().exec('UPDATE audits SET writer_pid = 1');
    const saved = asleep.complete(result, { pages: auditor.getPageRecords() });
    expect(saved.auditId).not.toBe(asleep.auditId);
    expect(db.getAudit(asleep.auditId)).toMatchObject({ status: 'running' });
    expect(db.getAudit(saved.auditId)).toMatchObject({ status: 'completed', pagesAudited: 8 });
  }, 60_000);

  it('keeps answers private, without errors or credentials, and for a week', async () => {
    const { db } = open();
    const writer = AuditWriter.begin(base, { db });
    const journal = RunJournal.create(db, writer.auditId, {})!;
    const file = join(dirname(db.path), 'runs', `${writer.auditId}.db`);
    expect(statSync(file).mode & 0o077).toBe(0);
    const answer = (statusCode: number) => async () => ({ html: '<title>x</title>', $: load(''), headers: {}, statusCode, responseTime: 1 });
    await journal.page('http://a.test/ok', answer(200));
    await journal.page('http://a.test/missing', answer(404));
    await journal.page('http://a.test/busy', answer(503));
    await journal.page('http://user:pw@a.test/', answer(200));
    await expect(journal.page('http://a.test/down', () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(journal.pages).toBe(2);
    journal.close();

    db.getDb().exec("UPDATE audits SET status = 'interrupted'");
    pruneJournals(db);
    expect(existsSync(file)).toBe(true);
    utimesSync(file, new Date(), new Date(Date.now() - 8 * 86_400_000));
    pruneJournals(db);
    expect(existsSync(file)).toBe(false);
  });
});

describe('a run whose process is gone', () => {
  const start = (db: AuditsDatabase, set: string) => {
    const writer = AuditWriter.begin(base, { db });
    db.getDb().exec(`UPDATE audits SET ${set} WHERE audit_id = '${writer.auditId}'`);
    return writer;
  };

  it('is marked interrupted when the database is next opened, and only then', () => {
    const { db, file } = open();
    const own = start(db, 'overall_score = 0');
    const dead = start(db, 'writer_pid = 2147483646');
    const elsewhere = start(db, "writer_host = 'another-machine'");
    const silent = start(db, "writer_host = 'another-machine', heartbeat_at = datetime('now', '-1 hour')");
    // From another tool or an older version: no writer to judge by
    const foreign = start(db, "writer_host = NULL, writer_pid = NULL, heartbeat_at = NULL");
    const again = AuditsDatabase.open(file);
    cleanups.push(() => again.close());
    const status = (writer: AuditWriter) => again.getAudit(writer.auditId)!.status;
    expect([own, dead, elsewhere, silent, foreign].map(status)).toEqual(['running', 'interrupted', 'running', 'interrupted', 'running']);
    // One that was only asleep takes its row back
    silent.flush();
    expect(status(silent)).toBe('running');
  });
});

describe('the CLI', () => {
  let bundleDir: string;
  let work: string;
  beforeAll(async () => {
    bundleDir = await bundleCli('seomator-writer-');
    work = mkdtempSync(join(tmpdir(), 'seomator-writer-'));
    writeFileSync(
      join(work, 'seomator.toml'),
      '[crawler]\nconcurrency = 2\nper_host_concurrency = 2\ndelay_ms = 0\nper_host_delay_ms = 0\n\n[external_links]\nenabled = false\n'
    );
  }, 60_000);
  afterAll(() => {
    for (const dir of [bundleDir, work]) if (dir) rmSync(dir, { recursive: true, force: true });
  });

  function audit(home: string, extra: string[] = []) {
    const child = spawn(
      process.execPath,
      [join(bundleDir, 'cli.js'), 'audit', base, '--crawl', '-m', String(PAGES), '--config', join(work, 'seomator.toml'), '--format', 'json', '-o', join(home, `${Math.random()}.json`), ...extra],
      { cwd: home, env: { ...process.env, NODE_OPTIONS: '', SEOMATOR_HOME: home, SEOMATOR_NO_UPDATE_CHECK: '1' }, stdio: 'ignore' }
    );
    return { child, ended: new Promise<number | null>((done) => child.on('close', done)) };
  }

  it('killed mid-crawl, leaves a sound database with the pages it had', async () => {
    delay = 400;
    const home = mkdtempSync(join(work, 'home-'));
    const { child, ended } = audit(home);
    const file = join(home, 'audits.db');
    // Watched from outside, on a connection of its own
    const pages = () => {
      try {
        const db = new Database(file, { readonly: true, fileMustExist: true });
        try {
          return db.prepare('SELECT COUNT(*) FROM audit_pages').pluck().get() as number;
        } finally {
          db.close();
        }
      } catch {
        return 0;
      }
    };
    await vi.waitFor(() => expect(pages()).toBeGreaterThan(2), { timeout: 30_000, interval: 50 });
    child.kill('SIGKILL');
    await ended;

    const db = AuditsDatabase.open(file);
    cleanups.push(() => db.close());
    expect(db.getDb().pragma('integrity_check', { simple: true })).toBe('ok');
    expect(db.getDb().pragma('foreign_key_check')).toEqual([]);
    const [audit_] = listAudits(db, { status: 'all' });
    expect(audit_).toMatchObject({ status: 'interrupted' });
    // How it was measured was written with the row, not at the end
    expect(db.getAudit(audit_!.auditId)!.run).toMatchObject({
      crawl: true, maxPages: PAGES, scoringVersion: SCORING_VERSION, enableRules: ['*'], disableRules: [], checkSitemapUrls: true, crawlSitemapUrls: true,
    });
    expect(audit_!.pagesAudited).toBeGreaterThan(2);
    expect(audit_!.pagesAudited).toBeLessThan(PAGES);
    const { total } = db.listPages(audit_!.id);
    expect(total).toBe(audit_!.pagesAudited);
    // Counts and rows agree: every scored page has one outcome per rule
    const counts = db.getResultCounts(audit_!.id);
    expect(counts.warn + counts.fail + counts.notMeasured).toBe(db.getAllResults(audit_!.id).length);
    for (const rule of getAuditDetail(db, audit_!.auditId)!.result.categoryResults.flatMap((c) => c.results)) {
      expect((rule as { totalPages?: number }).totalPages, rule.ruleId).toBe(total);
    }

    // and `--resume` finishes it, in the same row, with the settings it had
    delay = 0;
    let requests = 0;
    const count = (req: http.IncomingMessage) => void (isPageRequest(req) && requests++);
    server.on('request', count);
    const report = join(home, 'resumed.json');
    expect([0, 1]).toContain(await audit(home, ['--resume', '-m', '5', '-o', report]).ended);
    server.off('request', count);
    expect(JSON.parse(readFileSync(report, 'utf8')).crawledPages).toBe(PAGES);
    expect(requests).toBeLessThanOrEqual(PAGES - total);
    expect(listAudits(db, { status: 'all' })).toMatchObject([{ auditId: audit_!.auditId, status: 'completed', pagesAudited: PAGES }]);
  }, 60_000);

  it('runs two audits into one database at the same time, and --no-save writes nothing', async () => {
    const home = mkdtempSync(join(work, 'home-'));
    const codes = await Promise.all([audit(home).ended, audit(home).ended]);
    for (const code of codes) expect([0, 1]).toContain(code);
    const db = AuditsDatabase.open(join(home, 'audits.db'));
    cleanups.push(() => db.close());
    expect(db.getDb().pragma('integrity_check', { simple: true })).toBe('ok');
    const audits = listAudits(db, { status: 'all' });
    expect(audits.map((a) => [a.status, a.pagesAudited])).toEqual([['completed', PAGES], ['completed', PAGES]]);
    expect(audits[0]!.overallScore).toBe(audits[1]!.overallScore);
    expect(db.getResultCounts(audits[0]!.id)).toEqual(db.getResultCounts(audits[1]!.id));

    const empty = mkdtempSync(join(work, 'home-'));
    await audit(empty, ['--no-save']).ended;
    expect(() => new Database(join(empty, 'audits.db'), { fileMustExist: true })).toThrow();
  }, 90_000);
});
