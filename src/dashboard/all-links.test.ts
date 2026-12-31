/**
 * Every link of an audit in three lists. What a list counts is as many rows in
 * another, and the numbers are those the page's own list and `inlinks` have,
 * on a site with redirects, repeats, canonicals and links of pages to themselves.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { parse } from 'csv-parse/sync';
import '../rules/loader.js';
import { Auditor } from '../audit/auditor.js';
import { AuditWriter } from '../storage/audit-writer.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { asBeforeRedirectRows, saveLinkedAudit, tempDatabase } from '../storage/audits-db/test-fixtures.js';
import { LINK_CHECKS, type AllLinksQuery, type AnchorSummary, type LinkRow, type TargetSummary } from '../storage/audits-db/links-model.js';
import type { LinksOptions } from '../commands/links.js';
import { createLinkRoutes } from './links-api.js';
import { allLinksCsv, listAllLinks, listAuditLinks, listBrokenLinks, type AllLinksDto } from './links.js';
import { createServer } from './server.js';

const shared = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock('../storage/index.js', async (original) => ({
  ...(await original<typeof import('../storage/index.js')>()),
  getAuditsDatabase: () => shared.db,
  closeAuditsDatabase: () => {},
}));
const { runLinks } = await import('../commands/links.js');

let site: http.Server;
let api: http.Server;
let apiBase: string;
let db: AuditsDatabase;
let cleanup: () => void;
let at: string;
let auditId: string;

const listen = (server: http.Server) => new Promise<string>((done) => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));

/** `/old` leads to `/page` */
const MOVED: Record<string, string> = { '/old': '/page' };
const pagesOf = (): Record<string, string> => ({
  '/': '<nav><a href="/">Home</a><a href="/page">Page</a></nav><a href="/page"><img src="/x.png" alt="Page"></a><a href="/blog">Blog</a><a href="/old">Old name</a><a href="/variant"></a>',
  '/page': '<nav><a href="/">Home</a><a href="/page#top">Page</a></nav><a href="/gone">Gone</a>',
  '/blog': '<nav><a href="/">Home</a><a href="/page">Page</a></nav><a href="/page" rel="nofollow">page</a><a href="/gone">Gone</a><a href="/gone"></a><a href="https://elsewhere.invalid/dead" rel="sponsored">Çıkış, %50</a>',
  '/variant': `<link rel="canonical" href="${at}/page"><p>Same as the page</p>`,
});

beforeAll(async () => {
  site = http.createServer((req, res) => {
    const url = req.url ?? '';
    if (MOVED[url]) return void res.writeHead(301, { location: MOVED[url] }).end();
    const body = pagesOf()[url];
    res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="en"><title>${url}</title><body>${body ?? ''}</body></html>`);
  });
  at = await listen(site);
  ({ db, cleanup } = tempDatabase());
  shared.db = db;
  const writer = AuditWriter.begin(`${at}/`, { db });
  const auditor = new Auditor({ perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false }, recorder: writer });
  // As stored before a URL that redirects stopped repeating the page's links, which the lists must still leave out
  auditId = asBeforeRedirectRows(db, writer.complete(await auditor.auditWithCrawl(`${at}/`, 20, 1)).auditId);
  api = createServer({ token: 'secret', routes: createLinkRoutes({ db: () => db }) }).server;
  apiBase = `${await listen(api)}/api/audits/`;
}, 60_000);
afterAll(() => {
  for (const server of [site, api]) server?.close();
  cleanup?.();
});

type Of<L extends AllLinksDto['list']> = Extract<AllLinksDto, { list: L }>;
const links = (query: AllLinksQuery = {}) => listAllLinks(db, auditId, { limit: -1, ...query, list: 'links' }) as Of<'links'>;
const targets = (query: AllLinksQuery = {}) => listAllLinks(db, auditId, { limit: -1, ...query, list: 'targets' }) as Of<'targets'>;
const anchors = (query: AllLinksQuery = {}) => listAllLinks(db, auditId, { limit: -1, ...query, list: 'anchors' }) as Of<'anchors'>;
const path = (url: string) => url.replace(at, '');
const pagesOn = (rows: readonly LinkRow[]) => new Set(rows.map(({ source }) => source.url)).size;

/** Filters that each leave some links and take some away */
const FILTERS: AllLinksQuery[] = [
  {}, { scope: 'internal' }, { scope: 'external' }, { rel: 'nofollow' }, { rel: 'followed' }, { rel: 'sponsored' }, { type: 'image' }, { type: 'link' }, { placement: 'navigation' }, { placement: 'content' },
  { status: '4xx' }, { status: '200' }, { self: true }, { repeated: true }, { self: true, repeated: true }, { scope: 'internal', placement: 'content', rel: 'followed' },
];

describe('the links of a whole audit', () => {
  it('are the links on other pages, each page once', () => {
    const answer = links();
    expect(answer).toMatchObject({ stored: true, complete: true, notice: null, list: 'links' });
    expect(answer.rows.map(({ source, target, anchor, type }) => [path(source.url), path(target.url), anchor, type])).toEqual(
      expect.arrayContaining([['/', '/page', 'Page', 'image'], ['/', '/old', 'Old name', 'link'], ['/', '/variant', '', 'link'], ['/blog', '/gone', '', 'link']])
    );
    // 5 on "/", 2 on "/page", 6 on "/blog": not the menu's link of a page to itself, nor what "/old" repeats
    expect(answer.total).toBe(13);
    expect(answer.counts).toEqual({
      links: 13, pages: 3, targets: 7, followed: 11, nofollow: 1, internal: 12, external: 1, broken: 3, unverified: 0, notChecked: 1, redirected: 1,
      self: 2, canonicals: 1, redirects: 1, repeated: 3,
    });
    expect(links({ type: 'canonical' }).rows.map(({ source, target }) => [path(source.url), path(target.url)])).toEqual([['/variant', '/page']]);
    expect(links({ type: 'redirect' }).rows.map(({ source, target }) => [path(source.url), path(target.url)])).toEqual([['/old', '/page']]);
    expect(links({ self: true }).total).toBe(15);
    expect(links({ repeated: true }).total).toBe(16);
  });

  it('are those each page lists for itself, and the inlinks it counts', () => {
    const all = links().rows;
    for (const page of db.listPages(db.getAudit(auditId)!.id, { limit: -1 }).pages) {
      const { counts } = listAuditLinks(db, auditId, page.url)!;
      const here = all.filter(({ target }) => target.page === page.url);
      expect([page.url, here.length, pagesOn(here)]).toEqual([page.url, counts!.links, counts!.pages]);
      expect(page.inlinks).toBe(counts!.pages);
    }
    for (const row of listBrokenLinks(db, auditId, { check: 'broken' })!.rows) {
      expect(targets({ target: row.target.url }).rows).toMatchObject([{ links: row.links, pages: row.pages }]);
    }
  });

  it('leave a page that stands in for its address no link to itself', () => {
    const t = tempDatabase();
    try {
      const page = 'https://stand.test/';
      const id = saveLinkedAudit(t.db, page);
      const raw = t.db.getDb();
      // Its second page is only known by a URL that redirects to "/gone", which it links to
      raw.prepare("UPDATE audit_pages SET redirects = 1, final_url = ? WHERE url = ?").run(`${page}gone`, `${page}a`);
      const { counts } = listAuditLinks(t.db, id, `${page}gone`)!;
      expect(counts).toMatchObject({ links: 1, self: 1 });
      expect(listAllLinks(t.db, id)).toMatchObject({ total: 2, counts: { links: 2, self: 1 } });
    } finally {
      t.cleanup();
    }
  });
});

describe('a number of a list', () => {
  it('is as many rows of the list it opens, whatever the filters', () => {
    for (const query of FILTERS) {
      const all = links(query);
      const said = JSON.stringify(query);
      expect(all.rows.length, said).toBe(all.total);
      const byUrl = targets(query);
      expect(byUrl.rows.length, said).toBe(byUrl.total);
      expect([byUrl.links, byUrl.rows.reduce((sum, row) => sum + row.links, 0)], said).toEqual([all.total, all.total]);
      for (const row of byUrl.rows as TargetSummary[]) {
        const opened = links({ ...query, target: row.target.url });
        expect([opened.total, pagesOn(opened.rows)], said).toEqual([row.links, row.pages]);
        expect(anchors({ ...query, target: row.target.url }).total, said).toBe(row.anchors);
        if (!query.rel) expect(links({ ...query, target: row.target.url, rel: 'nofollow' }).total, said).toBe(row.nofollow);
      }
      const byText = anchors(query);
      expect(byText.rows.length, said).toBe(byText.total);
      expect(byText.links + byText.withoutAnchor.links, said).toBe(all.total);
      for (const row of byText.rows as AnchorSummary[]) {
        const opened = links({ ...query, anchor: row.anchor });
        expect([opened.total, pagesOn(opened.rows)], said).toEqual([row.links, row.pages]);
        expect(targets({ ...query, anchor: row.anchor }).total, said).toBe(row.targets);
        expect(row.onlyTarget?.url ?? null, said).toBe(row.targets === 1 ? opened.rows[0]!.target.url : null);
        expect(opened.rows.filter(({ type }) => type === 'image').length, said).toBe(row.images);
      }
      const bare = links({ ...query, withoutAnchor: true });
      expect([bare.total, pagesOn(bare.rows), targets({ ...query, withoutAnchor: true }).total], said).toEqual([byText.withoutAnchor.links, byText.withoutAnchor.pages, byText.withoutAnchor.targets]);
    }
  });

  it('by check is the list with that check', () => {
    for (const of of [links, targets, anchors]) {
      for (const query of FILTERS) {
        const { checks, total } = of(query);
        expect(checks!.all).toBe(total);
        for (const check of [...LINK_CHECKS, 'redirect'] as const) {
          const narrowed = of({ ...query, check });
          expect([narrowed.total, narrowed.rows.length], `${check} ${JSON.stringify(query)}`).toEqual([checks![check], checks![check]]);
          expect(narrowed.checks).toEqual(checks);
        }
      }
    }
    expect(links().checks).toMatchObject({ broken: links().counts!.broken, redirect: links().counts!.redirected, 'not-checked': links().counts!.notChecked });
  });
});

describe('a list', () => {
  it('tells a text apart by its case, and puts links without one aside', () => {
    expect(anchors({ sort: 'anchor' }).rows.map(({ anchor, links: n, targets: to, images }) => [anchor, n, to, images])).toEqual([
      ['Blog', 1, 1, 0], ['Gone', 2, 1, 0], ['Home', 2, 1, 0], ['Old name', 1, 1, 0], ['Page', 3, 1, 1], ['page', 1, 1, 0], ['Çıkış, %50', 1, 1, 0],
    ]);
    expect(anchors().withoutAnchor).toEqual({ links: 2, pages: 2, targets: 2 });
  });

  it('searches what it shows, whatever the case and the accents', () => {
    expect(links({ search: 'CIKIS' }).total).toBe(1);
    expect(links({ search: '/blog' }).rows.every(({ source, target }) => `${source.url} ${target.url}`.includes('/blog'))).toBe(true);
    expect(links({ search: '/blog' }).total).toBe(7);
    expect(targets({ search: '/BLOG' }).rows.map(({ target }) => path(target.url))).toEqual(['/blog']);
    expect(anchors({ search: 'page' }).rows.map(({ anchor }) => anchor)).toEqual(['Page', 'page']);
  });

  it('is sorted either way and cut to a slice, which leaves its totals', () => {
    const key: Record<string, (row: LinkRow) => string | number> = {
      source: ({ source }: LinkRow) => source.url, url: ({ target }: LinkRow) => target.url, status: ({ target }: LinkRow) => target.status ?? Infinity,
    };
    for (const [sort, of] of Object.entries(key)) {
      const values = links({ sort }).rows.map(of);
      expect(values, sort).toEqual([...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    expect(links({ sort: '-position' }).rows).toEqual([...links().rows].reverse());
    expect(links({ sort: '-status' }).rows.at(-1)!.target.status).toBeNull();
    expect(targets().rows.map(({ links: n }) => n)).toEqual([...targets().rows.map(({ links: n }) => n)].sort((a, b) => b - a));
    expect(targets({ sort: 'pages' }).rows.at(-1)!.pages).toBe(2);
    for (const of of [links, targets, anchors]) {
      const { rows, total } = of();
      expect(of({ limit: 2, offset: 1 })).toMatchObject({ total, rows: rows.slice(1, 3) });
      expect(of({ limit: 2, offset: 500 })).toMatchObject({ total, rows: [] });
    }
  });

  it('refuses what cannot be asked', () => {
    for (const query of [{ list: 'pages' }, { sort: 'pages' }, { list: 'anchors', sort: 'url' }, { status: 'bad' }, { check: 'dead' }, { type: 'a' }, { anchor: 'x', withoutAnchor: true }]) {
      expect(() => listAllLinks(db, auditId, query as AllLinksQuery), JSON.stringify(query)).toThrow();
    }
    expect(listAllLinks(db, 'nope')).toBeNull();
  });

  it('is not empty but unknown for an audit without a link list', () => {
    const t = tempDatabase();
    try {
      const id = saveLinkedAudit(t.db, 'https://older.test/');
      t.db.getDb().prepare('UPDATE audits SET links_state = NULL').run();
      expect(listAllLinks(t.db, id, { list: 'targets' })).toMatchObject({ stored: false, notice: expect.stringContaining('older version'), counts: null, checks: null, rows: [] });
      expect(allLinksCsv(t.db, id)).toBeNull();
      // Of a crawl that was cut short: what it stored, and it is not remembered as the whole
      t.db.getDb().prepare("UPDATE audits SET links_state = 'partial', status = 'interrupted'").run();
      expect(listAllLinks(t.db, id)).toMatchObject({ stored: true, complete: false, total: 3, notice: expect.stringContaining('interrupted') });
      t.db.getDb().prepare('DELETE FROM audit_link_edges WHERE position = 1').run();
      expect(listAllLinks(t.db, id)).toMatchObject({ total: 2, counts: { links: 2 } });
    } finally {
      t.cleanup();
    }
  });
});

async function cli(target: string | undefined, options: Partial<LinksOptions>) {
  const out: string[] = [];
  const err: string[] = [];
  const spies = [
    vi.spyOn(console, 'log').mockImplementation((text) => void out.push(String(text))),
    vi.spyOn(console, 'error').mockImplementation((text) => void err.push(String(text))),
    vi.spyOn(process.stdout, 'write').mockImplementation((text) => (out.push(String(text)), true)),
  ];
  const before = process.exitCode;
  process.exitCode = undefined;
  try {
    await runLinks(target, { format: 'json', ...options });
    return { out: out.join(''), err: err.join('\n'), code: process.exitCode };
  } finally {
    process.exitCode = before;
    spies.forEach((spy) => spy.mockRestore());
  }
}
const get = (address: string) => fetch(apiBase + address, { headers: { 'x-seomator-token': 'secret' } });
const records = (text: string, delimiter = ',') => parse(text, { bom: true, columns: true, delimiter }) as Array<Record<string, string>>;

describe('the command line and the API', () => {
  it('give the same answer, for each list', async () => {
    for (const list of ['links', 'targets', 'anchors'] as const) {
      const query = { list, scope: 'internal', rel: 'followed', placement: 'content', sort: '-anchor', limit: 2 } as const;
      const asked = list === 'targets' ? { ...query, sort: '-url' } : query;
      const expected = listAllLinks(db, auditId, asked)!;
      expect(expected.rows.length).toBeGreaterThan(0);
      expect(await (await get(`${auditId}/links/all?${new URLSearchParams(Object.entries(asked).map(([key, value]) => [key, String(value)]))}`)).json()).toEqual(expected);
      expect(JSON.parse((await cli(auditId, { ...asked, all: true })).out)).toEqual(expected);
    }
    expect(JSON.parse((await cli(auditId, { all: true, check: 'broken', rel: 'ugc' })).out)).toMatchObject({ total: 0, rows: [] });
    expect(JSON.parse((await cli(undefined, { audit: auditId, all: true, withoutAnchor: true, self: true })).out)).toEqual(links({ withoutAnchor: true, self: true }));
  });

  it('write a record per row as CSV', async () => {
    const http = await get(`${auditId}/links/all.csv?check=broken`);
    expect(http.headers.get('content-disposition')).toContain(`all-links-${auditId}.csv`);
    const text = await http.text();
    expect(records(text).map((row) => [path(row['Source URL']!), path(row['Target URL']!), row['Anchor text']])).toEqual(links({ check: 'broken' }).rows.map(({ source, target, anchor }) => [path(source.url), path(target.url), anchor]));
    expect((await cli(auditId, { all: true, check: 'broken', format: 'csv' })).out).toBe(text.startsWith('\uFEFF') ? text : `\uFEFF${text}`);
    expect(records((await cli(auditId, { list: 'targets', format: 'tsv' })).out, '\t').map((row) => [row['Target URL'], Number(row['Links']), Number(row['Pages'])])).toEqual(targets().rows.map((row) => [row.target.url, row.links, row.pages]));
    const texts = records((await cli(auditId, { list: 'anchors', format: 'csv' })).out);
    expect(texts.map((row) => row['Anchor text'])).toEqual([...anchors().rows.map(({ anchor }) => anchor), '']);
    expect(texts.at(-1)).toMatchObject({ Links: '2', Pages: '2', 'Target URLs': '2' });
  });

  it('show them as text', async () => {
    const all = (await cli(auditId, { all: true, format: 'table' })).out;
    expect(all).toContain('13 links on 3 pages to 7 URLs');
    expect(all).toContain('2 links of a page to itself (--self)');
    expect((await cli(auditId, { list: 'anchors', format: 'table' })).out).toContain('2 links without a text, on 2 pages to 2 URLs');
    expect((await cli(auditId, { list: 'targets', format: 'table', limit: 2 })).out).toContain('1–2 of 7 linked URLs');
  });

  it('refuse what does not go together', async () => {
    for (const options of [{ all: true, in: true }, { list: 'targets', out: true }, { broken: true, target: 'x' }, { anchor: 'x' }, { all: true, viaRedirects: true }, { all: true, sort: 'pages' }] as Array<Partial<LinksOptions>>) {
      expect((await cli(auditId, options)).code, JSON.stringify(options)).toBe(2);
    }
    expect((await get(`${auditId}/links/all?sort=size`)).status).toBe(400);
    expect((await get(`${auditId}/links/all.csv?list=pages`)).status).toBe(400);
    expect((await get('2020-01-01-abcdef/links/all')).status).toBe(404);
  });
});
