/**
 * A crawl of several hosts: each keeps to its own robots.txt, Crawl-delay,
 * request spacing and sitemap, and is judged by its own files. The start host
 * alone, which is the default, names the hosts it left out.
 *
 * The fixture hosts are one local server told apart by the Host header; the
 * mocked resolvers answer for them, so no real DNS lookup is made.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AuditResult, RuleResult } from '../types.js';
import type { AuditorOptions } from '../audit/auditor.js';
import { CLOCK_MS, aheadOfSlot } from '../net/test-spacing.js';
import type { PageAnswers } from '../pages/page-answers.js';

vi.mock('node:dns', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:dns')>();
  const lookup = (host: string, options: unknown, callback?: unknown) => {
    const cb = (typeof options === 'function' ? options : callback) as (...args: unknown[]) => void;
    const opts = (typeof options === 'object' && options) || {};
    if (!host.endsWith('.test')) return (real.lookup as (...args: unknown[]) => void)(host, opts, cb);
    process.nextTick(() => ((opts as { all?: boolean }).all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)));
  };
  return { ...real, default: { ...real, lookup }, lookup };
});
vi.mock('node:dns/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:dns/promises')>();
  const lookup = (async (host: string, options?: { all?: boolean }) => {
    if (!host.endsWith('.test')) return real.lookup(host, options as never);
    return options?.all ? [{ address: '127.0.0.1', family: 4 }] : { address: '127.0.0.1', family: 4 };
  }) as typeof real.lookup;
  return { ...real, default: { ...real, lookup }, lookup };
});

const { Auditor } = await import('../audit/auditor.js');
const { coverageLine } = await import('../reporters/coverage-line.js');
const { allResults } = await import('../testing/test-results.js');
const { AuditWriter } = await import('../storage/audit-writer.js');
const { RunJournal, findInterrupted } = await import('../storage/run-journal.js');
const { tempDatabase } = await import('../storage/audits-db/test-fixtures.js');
const { getAuditDetail } = await import('../dashboard/queries.js');
const { getPageDetail, getPagesOverview, listAuditPages, pagesCsv } = await import('../dashboard/pages.js');
const { compareStored } = await import('../dashboard/comparison.js');
const { listPageVersions } = await import('../diff/stored.js');
await import('../rules/loader.js');

let server: http.Server;
let port: number;
let log: Array<{ host: string; path: string; method: string; html: boolean; at: number }> = [];

const SUPPORT_DELAY_MS = 600;
const HOST_DELAY_MS = 120;

const words = (about: string) => `<p>${`Words about ${about}. `.repeat(40)}</p>`;
/** Every page of the fixture: its links, by host and path */
function links(host: string, path: string): string[] | null {
  const www = (p: string) => `http://www.shop.test:${port}${p}`;
  const support = (p: string) => `http://support.shop.test:${port}${p}`;
  const apps = (p: string) => `http://apps.shop.test:${port}${p}`;
  const pages: Record<string, string[]> = {
    'www /': ['/a', '/b', support('/'), apps('/'), `http://partner.test:${port}/`, `ttps://www.shop.test:${port}/typo`, 'mailto:a@shop.test', 'tel:+90', 'javascript:void(0)'],
    'www /a': ['/', support('/s1'), support('/s2')],
    'www /b': ['/'],
    'www /listed': ['/only-from-listed'],
    'www /only-from-listed': ['/'],
    'support /': ['/s1', '/s2', '/s3', '/blocked', www('/')],
    'support /s1': [],
    'support /s2': [],
    'support /s3': [],
    'support /s-listed': [],
    'apps /': ['/x1', '/x2'],
    'apps /x1': [],
    'apps /x2': [],
  };
  return pages[`${host} ${path}`] ?? null;
}
const sitemap = (urls: string[]) =>
  `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((url) => `<url><loc>${url}</loc></url>`).join('')}</urlset>`;

// Status checks send a browser's Accept too, which also takes images: a page is asked for without them
const isPageRequest = (accept: unknown) => String(accept).startsWith('text/html') && !String(accept).includes('image/');

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const name = (req.headers.host ?? '').replace(/:\d+$/, '');
    const host = name.replace('.shop.test', '');
    const path = req.url ?? '/';
    log.push({ host: name, path, method: req.method ?? '', html: isPageRequest(req.headers.accept), at: Date.now() });
    const send = (type: string, body: string) => {
      res.writeHead(200, { 'content-type': type });
      res.end(body);
    };
    const own = `http://${name}:${port}`;
    if (path === '/robots.txt') {
      if (host === 'www') return send('text/plain', `User-agent: *\nDisallow: /s1\nSitemap: ${own}/sitemap.xml\n`);
      if (host === 'support') return send('text/plain', `User-agent: *\nDisallow: /blocked\nCrawl-delay: ${SUPPORT_DELAY_MS / 1000}\nSitemap: ${own}/sitemap.xml\n`);
    }
    if (path === '/sitemap.xml') {
      if (host === 'www') return send('application/xml', sitemap([`${own}/`, `${own}/listed`]));
      if (host === 'support') return send('application/xml', sitemap([`${own}/`, `${own}/s-listed`]));
    }
    const found = links(host, path);
    if (!found) return void res.writeHead(404, { 'content-type': 'text/html' }).end('<!doctype html><title>Not found</title>');
    send(
      'text/html; charset=utf-8',
      `<!doctype html><html lang="en"><head><title>Page ${path} of ${host}</title></head><body><main><h1>${host} ${path}</h1>` +
        `${words(`${host}${path}`)}${found.map((href, i) => `<a href="${href}">Target number ${i}</a>`).join(' ')}</main></body></html>`
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => server?.close());
beforeEach(() => void (log = []));

const start = () => `http://www.shop.test:${port}/`;
const at = (host: string) => `${host}.shop.test:${port}`;
const make = (options: AuditorOptions = {}) =>
  new Auditor({ measureCwv: false, externalLinks: { enabled: false }, delayMs: 0, perHostDelayMs: HOST_DELAY_MS, ...options });
const crawl = (options: AuditorOptions = {}, max = 50): Promise<AuditResult> => make(options).auditWithCrawl(start(), max, 4);
const resultsOf = (result: AuditResult, ruleId: string): RuleResult[] => allResults(result).filter((r) => r.ruleId === ruleId);
const pageUrlOf = (r: RuleResult) => String(r.details?.['pageUrl'] ?? '');
/** Requests a crawl makes for pages: before the scoring's own */
const asked = (host: string) => log.filter((line) => line.host === `${host}.shop.test`);
const paths = (result: AuditResult) => (result.coverage?.pages ?? []).map((url) => url.replace(/^http:\/\//, '').replace(`:${port}`, '')).sort();

describe('a crawl of the start host alone', () => {
  it('leaves the other hosts out and says which, with how many pages link to them', async () => {
    const result = await crawl();
    expect(new Set(paths(result).map((path) => path.split('/')[0]))).toEqual(new Set(['www.shop.test']));
    expect(result.coverage?.hosts).toBeUndefined();
    expect(result.coverage?.outOfScope).toEqual([
      { host: 'support.shop.test', pages: 2, links: 3 },
      { host: 'apps.shop.test', pages: 1, links: 1 },
    ]);
    expect(coverageLine(result)).toContain(
      'Not crawled (other hosts of this domain): support.shop.test (2 pages link to it), apps.shop.test (1 page links to it); include them with --include-subdomains'
    );
    expect(result.run?.includeSubdomains).toBeUndefined();
  }, 60_000);

  it('never queues what is not http, reports a mistyped scheme as invalid, and ends without gaps', async () => {
    const result = await crawl();
    expect(result.completionState).toBe('completed');
    expect(result.coverage).toMatchObject({ failed: 0, notFetched: 0 });
    expect(log.some(({ path }) => path === '/typo')).toBe(false);
    const invalid = resultsOf(result, 'links-invalid').find((r) => pageUrlOf(r) === start());
    expect(invalid).toMatchObject({ status: 'warn', details: { byReason: { malformed: 1, javascript: 1 } } });
  }, 60_000);
});

describe('sitemap pages no link leads to', () => {
  it('are audited with the slots left over, and stay orphans without a depth', async () => {
    const result = await crawl();
    expect(paths(result)).toEqual(['www.shop.test/', 'www.shop.test/a', 'www.shop.test/b', 'www.shop.test/listed', 'www.shop.test/only-from-listed']);
    expect(result.coverage).toMatchObject({ sitemapPages: 2, measured: 5 });
    expect(result.coverage?.sitemapEligible).toBeUndefined();
    expect(coverageLine(result)).toContain('Sitemap: crawled 2 pages no link leads to');
    expect(asked('www').filter(({ path }) => path === '/listed')[0]).toMatchObject({ method: 'GET' });
    const orphans = resultsOf(result, 'crawl-sitemap-orphan-urls').find((r) => r.status !== 'pass');
    expect(JSON.stringify(orphans?.details)).toContain('/listed');
  }, 60_000);

  it('are only checked, as before, when no slot is left or the option is off', async () => {
    const off = await crawl({ crawlSitemapUrls: false });
    expect(paths(off)).toEqual(['www.shop.test/', 'www.shop.test/a', 'www.shop.test/b']);
    expect(off.coverage).toMatchObject({ sitemapEligible: 1, sitemapChecked: 1 });
    expect(off.coverage?.sitemapPages).toBeUndefined();
    log = [];
    const full = await crawl({}, 3);
    expect(paths(full)).toEqual(paths(off));
    expect(full.coverage).toMatchObject({ sitemapEligible: 1, sitemapChecked: 1 });
    expect(full.overallScore).toBe(off.overallScore);
    const both = await crawl({}, 4);
    expect(both.coverage).toMatchObject({ sitemapPages: 1, measured: 4 });
  }, 60_000);
});

describe('a crawl with subdomains', () => {
  it('covers every host, each by its own robots.txt, delay and sitemap', async () => {
    const result = await crawl({ includeSubdomains: true });
    expect(paths(result)).toEqual([
      'apps.shop.test/', 'apps.shop.test/x1', 'apps.shop.test/x2',
      'support.shop.test/', 'support.shop.test/s-listed', 'support.shop.test/s1', 'support.shop.test/s2', 'support.shop.test/s3',
      'www.shop.test/', 'www.shop.test/a', 'www.shop.test/b', 'www.shop.test/listed', 'www.shop.test/only-from-listed',
    ]);
    expect(result.run).toMatchObject({ includeSubdomains: true });
    expect(result.coverage?.outOfScope).toBeUndefined();
    expect(result.coverage?.hosts).toEqual([
      { host: at('www'), pages: 5 },
      { host: at('support'), pages: 5, crawlDelayMs: SUPPORT_DELAY_MS },
      { host: at('apps'), pages: 3 },
    ]);
    expect(coverageLine(result)).toContain(`Hosts: ${at('www')} 5 pages, ${at('support')} 5 pages, ${at('apps')} 3 pages`);

    // robots.txt: read once a host, before its first page, and obeyed there only
    // (the start URL is asked once before, to see where it lands)
    for (const host of ['support', 'apps']) expect(asked(host)[0]?.path).toBe('/robots.txt');
    // (never as a page: the broken-link check still asks a linked URL's status)
    expect(asked('support').filter(({ path, html }) => html && path === '/blocked')).toEqual([]);
    expect(log.some(({ host }) => host === 'partner.test')).toBe(false);

    // Pace: each host by its own delay, and none waits for another's
    const pageTimes = (host: string) => {
      const requests = asked(host);
      const from = requests.findIndex(({ path }) => path === '/robots.txt');
      return { from: requests[from]!.at, times: requests.slice(from + 1).filter(({ path, html }) => html && links(host, path) !== null).map(({ at: time }) => time) };
    };
    for (const [host, gap] of [['support', SUPPORT_DELAY_MS], ['www', HOST_DELAY_MS], ['apps', HOST_DELAY_MS]] as const) {
      const { from, times } = pageTimes(host);
      expect(times.length, host).toBeGreaterThanOrEqual(3);
      expect(aheadOfSlot(from, times, gap), host).toBeLessThanOrEqual(CLOCK_MS);
    }
    const done = (host: string, path: string) => asked(host).find((line) => line.path === path)!.at;
    // Support's third page comes two of its delays in; in one queue with it, or
    // at its pace, the third page of apps could not come before
    expect(done('apps', '/')).toBeLessThan(pageTimes('support').times[1]!);
    expect(done('apps', '/x2')).toBeLessThan(pageTimes('support').times[2]!);
  }, 60_000);

  it('judges each host by its own files, once', async () => {
    const result = await crawl({ includeSubdomains: true });
    const statusOn = (ruleId: string, host: string) =>
      new Set(resultsOf(result, ruleId).filter((r) => pageUrlOf(r).startsWith(`http://${at(host)}`)).map((r) => r.status));
    expect(statusOn('technical-robots-txt-exists', 'apps')).not.toContain('pass');
    expect(resultsOf(result, 'technical-robots-txt-exists').filter((r) => r.status !== 'pass').every((r) => pageUrlOf(r).includes('apps.'))).toBe(true);
    expect(resultsOf(result, 'technical-sitemap-exists').filter((r) => r.status !== 'pass').every((r) => pageUrlOf(r).includes('apps.'))).toBe(true);
    // A page of support is not held to the start host's `Disallow: /s1`
    const detail = JSON.stringify(resultsOf(result, 'crawl-blocked-by-robots').concat(resultsOf(result, 'crawl-indexability-conflict')));
    expect(detail).not.toContain('Disallow: /s1');
  }, 60_000);

  it('obeys the total, the limit of one host and the hosts left out', async () => {
    const total = await crawl({ includeSubdomains: true }, 4);
    expect(total.coverage?.measured).toBe(4);
    expect(total.coverage?.hosts?.length).toBeGreaterThan(1);

    const perHost = await crawl({ includeSubdomains: true, maxPagesPerHost: 2, excludeHosts: ['apps.shop.test'] });
    expect(perHost.coverage?.hosts?.map(({ host, pages }) => [host, pages])).toEqual([[at('www'), 2], [at('support'), 2]]);
    expect(perHost.coverage?.hosts?.every(({ notCrawled }) => (notCrawled ?? 0) > 0)).toBe(true);
    expect(perHost.coverage?.outOfScope).toEqual([{ host: 'apps.shop.test', pages: 1, links: 1, excluded: true }]);
    expect(coverageLine(perHost)).not.toContain('--include-subdomains');
    expect(perHost.completionState).toBe('completed');

    const listed = await crawl({ hosts: ['apps.shop.test'] });
    expect(listed.coverage?.hosts?.map(({ host }) => host).sort()).toEqual([at('apps'), at('www')]);
    expect(listed.coverage?.outOfScope?.map(({ host }) => host)).toEqual(['support.shop.test']);
  }, 60_000);

  it('is stored, listed by host, compared and read back whole', async () => {
    const { db, cleanup } = tempDatabase();
    try {
      const store = async (options: AuditorOptions) => {
        const writer = AuditWriter.begin(start(), { db, html: { save: true, rendered: false, crawlsPerSite: 5, maxBytes: 1e8 } });
        const auditor = make({ ...options, recorder: writer });
        const result = await auditor.auditWithCrawl(start(), 50, 4);
        return { result, saved: writer.complete(result, { pages: auditor.getPageRecords(), site: auditor.getSiteFiles() }) };
      };
      const narrow = await store({});
      const wide = await store({ includeSubdomains: true });
      const { result } = getAuditDetail(db, wide.saved.auditId)!;
      expect(coverageLine(result)).toBe(coverageLine(wide.result));
      expect(coverageLine(getAuditDetail(db, narrow.saved.auditId)!.result)).toBe(coverageLine(narrow.result));

      expect(getPagesOverview(db, wide.saved.auditId)!.hosts).toEqual([
        { host: at('support'), count: 5 }, { host: at('www'), count: 5 }, { host: at('apps'), count: 3 },
      ]);
      const apps = listAuditPages(db, wide.saved.auditId, { filters: [`host=${at('apps')}`], columns: ['host', 'url', 'depth'] })!;
      expect(apps.total).toBe(3);
      expect(apps.rows[0]).toMatchObject({ host: at('apps') });
      expect([...pagesCsv(db, { id: wide.saved.id }, { columns: ['host', 'url'] })].join('')).toContain(`${at('support')},http://${at('support')}/s1`);
      const orphan = listAuditPages(db, wide.saved.auditId, { filters: ['url~s-listed'], columns: ['depth', 'inlinks', 'in_sitemap'] })!.rows[0];
      expect(orphan).toMatchObject({ depth: null, inlinks: 0, in_sitemap: true });

      const page = getPageDetail(db, wide.saved.auditId, `http://${at('support')}/s1`)!;
      expect(page.robots.state).toBe('not-stored');
      expect(page.sitemap).toMatchObject({ listed: false, found: null });
      expect(page.html.source).toBe(true);
      expect(page.numbers.length).toBeGreaterThan(5);
      expect(getPageDetail(db, wide.saved.auditId, `${start()}a`)!.robots.state).toBe('allowed');
      expect(listPageVersions(db, `http://${at('apps')}/x1`)).toHaveLength(1);

      const comparison = compareStored(db, wide.saved.auditId, narrow.saved.auditId)!;
      expect(JSON.stringify(comparison)).toContain('subdomains crawled');
    } finally {
      cleanup();
    }
  }, 60_000);

  it('goes on after an interruption without asking for a page twice', async () => {
    const { db, cleanup } = tempDatabase();
    const pages = () => log.filter(({ method, path, host, html }) => method === 'GET' && html && links(host.replace('.shop.test', ''), path) !== null);
    const options: AuditorOptions = { includeSubdomains: true, categories: ['core'] };
    try {
      const first = AuditWriter.begin(start(), { db });
      const journal = RunJournal.create(db, first.auditId, {})!;
      const controller = new AbortController();
      let fetched = 0;
      const answers: PageAnswers = {
        has: (url) => journal.has(url),
        render: (url, load) => journal.render(url, load),
        page: async (url, load) => {
          const answer = await journal.page(url, load);
          if (++fetched === 6) setTimeout(() => controller.abort(), 0);
          return answer;
        },
      };
      await expect(
        make({ ...options, recorder: first, answers, startedAt: journal.startedAt, signal: controller.signal }).auditWithCrawl(start(), 50, 1)
      ).rejects.toThrow();
      first.interrupt(true);
      journal.close();
      const before = pages().length;

      const found = findInterrupted(db, start())!;
      const writer = AuditWriter.resume(found, { db })!;
      const resumed = await make({ ...options, recorder: writer, answers: found.journal, startedAt: found.journal.startedAt }).auditWithCrawl(start(), 50, 1);
      writer.complete(resumed);
      found.journal.remove();
      // One page may have been in flight when the first run stopped
      expect(before).toBeGreaterThanOrEqual(6);
      const each = new Map<string, number>();
      for (const { host, path } of pages()) each.set(host + path, (each.get(host + path) ?? 0) + 1);
      each.delete('www.shop.test/');
      expect([...each.values()].reduce((sum, n) => sum + n - 1, 0)).toBeLessThanOrEqual(1);

      const straight = await make(options).auditWithCrawl(start(), 50, 1);
      expect(paths(resumed)).toEqual(paths(straight));
      expect(resumed.coverage?.hosts).toEqual(straight.coverage?.hosts);
      expect(resumed.overallScore).toBe(straight.overallScore);
    } finally {
      cleanup();
    }
  }, 60_000);
});
