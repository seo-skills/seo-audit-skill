/**
 * A crawl's links, read back: every kind of link with what came of its
 * target, the same answer from the command line and the API, and an audit
 * without a link list says so instead of showing none.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { parse } from 'csv-parse/sync';
import '../rules/loader.js';
import { Auditor } from '../audit/auditor.js';
import { AuditWriter } from '../storage/audit-writer.js';
import { AuditsDatabase } from '../storage/audits-db/index.js';
import { asBeforeRedirectRows, saveLinkedAudit, tempDatabase } from '../storage/audits-db/test-fixtures.js';
import type { LinkQuery, LinkRow } from '../storage/audits-db/links-model.js';
import type { LinksOptions } from '../commands/links.js';
import { createServer } from './server.js';
import { createLinkRoutes } from './links-api.js';
import { listAuditLinks, listBrokenLinks, type AuditLinksDto, type BrokenLinksDto } from './links.js';

const shared = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock('../storage/index.js', async (original) => ({
  ...(await original<typeof import('../storage/index.js')>()),
  getAuditsDatabase: () => shared.db,
  closeAuditsDatabase: () => {},
}));
const { runLinks } = await import('../commands/links.js');

const listen = (server: http.Server, host: string) => new Promise<number>((done) => server.listen(0, host, () => done((server.address() as AddressInfo).port)));

let db: AuditsDatabase;
let cleanup: () => void;
let site: http.Server;
let other: http.Server;
let api: http.Server;
let at: string;
let away: string;
let apiBase: string;
let auditId: string;

const NAV = '<nav><a href="/">Home</a><a href="/a">Ürünler</a></nav>';
const pagesOf = (): Record<string, string> => ({
  '/': `${NAV}<main><a href="/a#top">Page A</a><a href="/b" rel="nofollow">Page B</a><a href="/gone">Broken one</a><a href="/old">Moved</a>
    <a href="${away}/ok" rel="noopener UGC">Partner</a><a href="${away}/dead" rel="sponsored">Dead partner</a></main>`,
  '/a': `${NAV}<main><a href="/b"><img src="/x.png" alt="Picture of B"></a><a href="/gone">Broken two</a><a href="/gone">=again</a><a href="/new">New</a></main>`,
  '/b': `<link rel="canonical" href="${at}/a">${NAV}<main><p>${'words here '.repeat(20)}</p></main>`,
  '/new': `${NAV}<main><a href="/b">From new</a></main>`,
});

beforeAll(async () => {
  other = http.createServer((req, res) => void res.writeHead(req.url === '/ok' ? 200 : 404, { 'content-type': 'text/html' }).end('<title>o</title>'));
  // Another host name for the same machine, so its links are external
  away = `http://localhost:${await listen(other, '127.0.0.1')}`;
  site = http.createServer((req, res) => {
    if (req.url === '/old') return void res.writeHead(301, { location: '/new' }).end();
    const body = pagesOf()[req.url ?? ''];
    res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="en"><title>${req.url}</title>${body ?? ''}</html>`);
  });
  at = `http://127.0.0.1:${await listen(site, '127.0.0.1')}`;

  ({ db, cleanup } = tempDatabase());
  shared.db = db;
  const writer = AuditWriter.begin(`${at}/`, { db });
  const auditor = new Auditor({ perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: true }, recorder: writer });
  ({ auditId } = writer.complete(await auditor.auditWithCrawl(`${at}/`, 20, 1)));
  // As stored before a URL that redirects stopped repeating the page's links, which the filters must still tell apart
  asBeforeRedirectRows(db, auditId);
  api = createServer({ token: 'secret', routes: createLinkRoutes({ db: () => db }) }).server;
  apiBase = `http://127.0.0.1:${await listen(api, '127.0.0.1')}/api/audits/`;
}, 60_000);
afterAll(() => {
  for (const server of [site, other, api]) server?.close();
  cleanup?.();
});

const links = (path: string, query: LinkQuery = {}) => listAuditLinks(db, auditId, `${at}${path}`, query)!;
const path = (url: string) => url.replace(at, '').replace(away, 'away:');
const seen = (rows: LinkRow[]) => rows.map(({ source, target, anchor, type }) => [path(source.url), path(target.url), anchor, type]);

describe('the links of a crawl', () => {
  it('to a page: who links, with which text and rel', () => {
    const answer = links('/b');
    expect(answer).toMatchObject({ stored: true, complete: true, notice: null, crawled: true, direction: 'in', total: 3 });
    const own = [
      ['/', '/b', 'Page B', 'link'],
      ['/a', '/b', 'Picture of B', 'image'],
      ['/new', '/b', 'From new', 'link'],
    ];
    expect(seen(answer.rows).sort()).toEqual(own);
    // "/old" redirects to "/new": its copy of that page's links is no second page
    const all = links('/b', { repeated: true });
    expect(seen(all.rows).sort()).toEqual([...own, ['/old', '/b', 'From new', 'link']]);
    expect(answer.rows[0]).toMatchObject({ nofollow: true, sponsored: false, ugc: false, placement: 'content', source: { status: 200, redirectsTo: null } });
    expect(all.rows.find(({ source }) => source.url === `${at}/old`)!.source).toEqual({ url: `${at}/old`, status: 301, redirectsTo: `${at}/new` });
    expect(answer.counts).toMatchObject({ links: 3, pages: 3, nofollow: 1, followed: 2, self: 0, repeated: 1, listed: 3 });
  });

  it('on a page: every target with what came of it, and its canonical and redirect', () => {
    const { rows, counts } = links('/', { direction: 'out' });
    expect(rows.map(({ target }) => [path(target.url), target.internal, target.check, target.status, target.redirectsTo && path(target.redirectsTo)])).toEqual([
      ['/a', true, 'ok', 200, null],
      ['/a', true, 'ok', 200, null],
      ['/b', true, 'ok', 200, null],
      ['/gone', true, 'broken', 404, null],
      ['/old', true, 'ok', 200, '/new'],
      ['away:/ok', false, 'ok', 200, null],
      ['away:/dead', false, 'broken', 404, null],
    ]);
    expect(rows.slice(-2)).toMatchObject([{ ugc: true, sponsored: false }, { ugc: false, sponsored: true }]);
    expect(rows[0]!.placement).toBe('navigation');
    // The menu's link to the page itself is counted, and listed when asked
    expect(counts).toEqual({ links: 7, pages: 6, followed: 4, nofollow: 1, internal: 5, external: 2, broken: 2, unverified: 0, notChecked: 0, redirected: 1, self: 1, canonicals: 0, redirects: 0, viaRedirects: { links: 0, pages: 0 }, repeated: 0, listed: 7, listedBroken: 2 });
    expect(links('/', { direction: 'out', self: true }).total).toBe(8);
    expect(seen(links('/b', { direction: 'out', type: 'canonical' }).rows)).toEqual([['/b', '/a', '', 'canonical']]);
    expect(seen(links('/new', { type: 'redirect' }).rows)).toEqual([['/old', '/new', '', 'redirect']]);
  });

  it('agree with the inlinks the page list counts', () => {
    const { pages } = db.listPages(db.getAudit(auditId)!.id, { limit: -1 });
    const counted = pages.filter((page) => page.inlinks !== null);
    expect(counted.length).toBeGreaterThan(3);
    for (const page of counted) {
      const rows = listAuditLinks(db, auditId, page.url, { limit: -1 })!.rows.filter(({ type }) => type === 'link' || type === 'image');
      expect([page.url, new Set(rows.map(({ source }) => source.url)).size]).toEqual([page.url, page.inlinks]);
    }
  });

  it('that are broken: each URL with the pages that carry it', () => {
    const broken = listBrokenLinks(db, auditId)!;
    expect(broken).toMatchObject({ stored: true, total: 2, links: 4 });
    expect(broken.rows.map(({ target, links: n, pages }) => [path(target.url), target.status, n, pages])).toEqual([
      ['/gone', 404, 3, 2],
      ['away:/dead', 404, 1, 1],
    ]);
    expect(broken.rows[0]!.sources.map(({ url, anchor }) => [path(url), anchor])).toEqual([['/', 'Broken one'], ['/a', 'Broken two']]);
    expect(listBrokenLinks(db, auditId, { sources: 1 })!.rows[0]).toMatchObject({ pages: 2, sources: { length: 1 } });
    expect(listBrokenLinks(db, auditId, { scope: 'external' })!.rows.map(({ target }) => path(target.url))).toEqual(['away:/dead']);
    expect(listBrokenLinks(db, auditId, { check: 'redirect' })!.rows.map(({ target }) => path(target.url))).toEqual(['/old']);
    expect(listBrokenLinks(db, auditId, { offset: 50 })).toMatchObject({ total: 2, links: 4, rows: [] });
    expect(listBrokenLinks(db, auditId, { sort: 'pages', limit: 1, offset: 1 })).toMatchObject({ total: 2, rows: [{ pages: 2 }] });
  });

  it('are found for a URL the crawl did not request, and not for one it never saw', () => {
    expect(listAuditLinks(db, auditId, `${away}/dead`)).toMatchObject({ crawled: false, total: 1, notice: null });
    expect(listAuditLinks(db, auditId, `${away}/dead`, { direction: 'out' })).toMatchObject({ total: 0, notice: expect.stringContaining('did not request') });
    // A last slash is a detail of how it was typed
    expect(links('/a/').url).toBe(`${at}/a`);
    expect(links('/never')).toBeNull();
    expect(listAuditLinks(db, 'nope', at)).toBeNull();
  });

  it('are filtered, sorted and cut to a slice', () => {
    const total = (query: LinkQuery) => links('/', { direction: 'out', ...query }).total;
    expect(total({ rel: 'followed' })).toBe(4);
    expect(total({ rel: 'nofollow' })).toBe(1);
    expect(total({ scope: 'external' })).toBe(2);
    expect(total({ check: 'broken' })).toBe(2);
    expect(total({ check: 'broken', scope: 'internal' })).toBe(1);
    expect(total({ check: 'redirect' })).toBe(1);
    expect(total({ status: '4xx' })).toBe(2);
    expect(total({ status: '200' })).toBe(5);
    expect(total({ placement: 'navigation' })).toBe(1);
    expect(total({ search: 'urun' })).toBe(1);
    expect(total({ search: '/DEAD' })).toBe(1);
    // For links to a page, the status is that of the page they are on
    expect(links('/b', { status: '301', repeated: true }).total).toBe(1);

    const anchors = (query: LinkQuery) => links('/', { direction: 'out', ...query }).rows.map(({ anchor }) => anchor);
    const inOrder = ['Broken one', 'Dead partner', 'Moved', 'Page A', 'Page B', 'Partner', 'Ürünler'];
    expect(anchors({ sort: 'anchor' })).toEqual(inOrder);
    expect(anchors({ sort: '-anchor' })).toEqual([...inOrder].reverse());
    expect(anchors({ sort: 'anchor', limit: 2, offset: 3 })).toEqual(inOrder.slice(3, 5));
    expect(links('/', { direction: 'out', limit: 2, offset: 3 })).toMatchObject({ total: 7, counts: { links: 7 } });
    expect(links('/', { direction: 'out', sort: '-status' }).rows[0]!.target.status).toBe(404);
    expect(() => links('/', { sort: 'size' as never })).toThrow(/not a sort/);
    expect(() => links('/', { status: 'bad' })).toThrow(/not a status/);
  });

  it('go when the audit is deleted', () => {
    const t = tempDatabase();
    try {
      const count = (table: string) => t.db.getDb().prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get();
      const [gone, kept] = [saveLinkedAudit(t.db, 'https://x.test/'), saveLinkedAudit(t.db, 'https://x.test/')];
      expect([count('audit_link_targets'), count('audit_links'), count('audit_link_edges')]).toEqual([4, 6, 6]);
      t.db.deleteAudit(gone);
      expect([count('audit_link_targets'), count('audit_links'), count('audit_link_edges')]).toEqual([2, 3, 3]);
      expect(listAuditLinks(t.db, kept, 'https://x.test/gone')!.total).toBe(2);
    } finally {
      t.cleanup();
    }
  });
});

const get = async (address: string) => {
  const response = await fetch(apiBase + address, { headers: { 'x-seomator-token': 'secret' } });
  return { status: response.status, body: (await response.json()) as any };
};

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

describe('the command line and the API', () => {
  it('give the same answer', async () => {
    const page = encodeURIComponent(`${at}/`);
    const http = (await get(`${auditId}/links?url=${page}&direction=out&check=broken&sort=-url&limit=1`)).body as AuditLinksDto;
    expect(http).toEqual(links('/', { direction: 'out', check: 'broken', sort: '-url', limit: 1 }));
    expect(JSON.parse((await cli(`${at}/`, { audit: auditId, out: true, broken: true, sort: '-url', limit: 1 })).out)).toEqual(http);
    const broken = (await get(`${auditId}/links/broken?sources=100`)).body as BrokenLinksDto;
    expect(broken.total).toBe(2);
    expect(JSON.parse((await cli(auditId, { broken: true })).out)).toEqual(broken);
    // The latest audit of the page's site, when none is named
    expect(JSON.parse((await cli(`${at}/b`, {})).out)).toEqual(links('/b'));
  });

  it('refuse what cannot be asked', async () => {
    const page = `url=${encodeURIComponent(`${at}/`)}`;
    expect(await get(`${auditId}/links`)).toMatchObject({ status: 400, body: { error: { code: 'invalid-option' } } });
    expect(await get(`${auditId}/links?${page}&check=dead`)).toMatchObject({ status: 400, body: { error: { message: expect.stringContaining('dead') } } });
    expect(await get(`${auditId}/links?${page}&limit=5000`)).toMatchObject({ status: 400 });
    expect(await get(`${auditId}/links?url=http://elsewhere.test/`)).toMatchObject({ status: 404 });
    expect(await get(`2020-01-01-abcdef/links?${page}`)).toMatchObject({ status: 404 });
    expect(await get('2020-01-01-abcdef/links/broken')).toMatchObject({ status: 404 });
    for (const [target, options] of [
      [undefined, {}],
      [`${at}/`, { in: true, out: true }],
      [auditId, { broken: true, rel: 'ugc' }],
      [`${at}/never`, { audit: auditId }],
      [`${at}/`, { audit: 'nope' }],
      [`${at}/`, { audit: auditId, sort: 'size' }],
    ] as Array<[string | undefined, Partial<LinksOptions>]>) {
      expect((await cli(target, options)).code, JSON.stringify(options)).toBe(2);
    }
  });

  it('write one record per link as CSV and TSV', async () => {
    const records = (text: string, delimiter: string) => parse(text, { bom: true, columns: true, delimiter }) as Array<Record<string, string>>;
    const out = records((await cli(`${at}/`, { audit: auditId, out: true, format: 'csv' })).out, ',');
    expect(out).toHaveLength(7);
    expect(out[2]).toMatchObject({ 'Source URL': `${at}/`, 'Target URL': `${at}/b`, 'Anchor text': 'Page B', Nofollow: 'yes', Check: 'ok' });
    const broken = records((await cli(auditId, { broken: true, format: 'tsv' })).out, '\t');
    expect(broken.map((row) => [path(row['Target URL']!), path(row['Source URL']!), row['Anchor text']])).toEqual([
      ['/gone', '/', 'Broken one'],
      ['/gone', '/a', 'Broken two'],
      // Text a spreadsheet would run is marked as text
      ['/gone', '/a', "'=again"],
      ['away:/dead', '/', 'Dead partner'],
    ]);
  });

  it('show them as text', async () => {
    const page = (await cli(`${at}/`, { audit: auditId, out: true, format: 'table' })).out;
    expect(page).toContain('7 links to 6 URLs');
    expect(page).toContain('1 link to itself left out');
    const broken = (await cli(auditId, { broken: true, format: 'table' })).out;
    expect(broken).toContain('2 broken URLs, 4 links to them');
    expect(broken).toMatch(/3 links on 2 pages\S*\n.*\/\S*\s.*"Broken one"/);
  });
});

/** A site whose start page links to `/gone` (404) and `/members` (403), as `/a` does to the first */
describe('links to pages of the site that answer 404 or 403', () => {
  let host: http.Server;
  let base: string;
  const PAGES: Record<string, string> = {
    '/': '<a href="/a">A</a><a href="/gone">Gone</a><a href="/members">Members</a><a href="/b">B</a><a href="/c">C</a><a href="/d">D</a>',
    '/a': '<a href="/gone">Gone too</a>',
    ...Object.fromEntries(['/b', '/c', '/d'].map((name) => [name, `<a href="/">Home</a><p>${name}</p>`])),
  };
  beforeAll(async () => {
    host = http.createServer((req, res) => {
      const body = PAGES[req.url ?? ''];
      res.writeHead(body ? 200 : req.url === '/members' ? 403 : 404, { 'content-type': 'text/html' }).end(`<!doctype html><html lang="en"><title>${req.url}</title><body>${body ?? 'no'}</body></html>`);
    });
    base = `http://127.0.0.1:${await listen(host, '127.0.0.1')}`;
  });
  afterAll(() => void host.close());

  const settings = { perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false } } as const;
  const short = (url: string) => url.slice(base.length);
  const brokenOf = (id: string) =>
    listBrokenLinks(db, id)!.rows.map(({ target, links: n, pages, sources }) => [short(target.url), target.check, target.status, target.reason, n, pages, sources.map(({ url }) => short(url)).sort()]);
  const GONE = ['/gone', 'broken', 404, 'HTTP 404', 2, 2, ['/', '/a']];
  /** The server refused this check: it may let a visitor in, so the link is not called broken */
  const membersOf = (id: string) =>
    listAuditLinks(db, id, `${base}/`, { direction: 'out', check: 'unverified' })!.rows.map(({ target }) => [short(target.url), target.status, target.reason]);
  const MEMBERS = [['/members', 403, 'refused (HTTP 403)']];

  /** @param stopAt - Cancel once these pages are stored: which one is scored first is not fixed */
  async function crawl(writer: AuditWriter, max: number, stopAt: string[] = []) {
    const controller = new AbortController();
    const missing = new Set(stopAt);
    const store = writer.page.bind(writer);
    writer.page = (...args) => {
      store(...args);
      if (missing.delete(short(args[0].url)) && missing.size === 0) controller.abort();
    };
    return new Auditor({ ...settings, recorder: writer, signal: controller.signal }).auditWithCrawl(`${base}/`, max, 1);
  }

  it('are broken or not verified, as the rule says, when the crawl fetched them, and when it only checked them', async () => {
    for (const max of [20, 2]) {
      const writer = AuditWriter.begin(`${base}/`, { db });
      const { auditId: id } = writer.complete(await crawl(writer, max));
      // With 2 pages the crawl reads "/" and "/a": the other links get a status check each
      expect(listAuditLinks(db, id, `${base}/gone`)!.crawled).toBe(max === 20);
      expect(brokenOf(id).sort(), `${max} pages`).toEqual([GONE]);
      expect(membersOf(id), `${max} pages`).toEqual(MEMBERS);
      expect(listAuditLinks(db, id, `${base}/`, { direction: 'out', check: 'broken' })!.rows.map(({ target }) => [short(target.url), target.status])).toEqual([['/gone', 404]]);
      expect(listAuditLinks(db, id, `${base}/gone`)).toMatchObject({ counts: { links: 2, pages: 2, broken: 2 } });
    }
  });

  it('are the same in a crawl that was cut short, and the same once it is continued', async () => {
    const first = AuditWriter.begin(`${base}/`, { db });
    await expect(crawl(first, 20, ['/', '/a', '/gone', '/members'])).rejects.toThrow();
    first.interrupt(true);
    expect(db.getAudit(first.auditId)).toMatchObject({ status: 'interrupted' });
    // "/", "/a", "/gone" and "/members" were stored: both answers are known, and named as such
    expect(brokenOf(first.auditId).sort()).toEqual([GONE]);
    expect(membersOf(first.auditId)).toEqual(MEMBERS);
    expect(listAuditLinks(db, first.auditId, `${base}/gone`)).toMatchObject({ complete: false, counts: { links: 2, pages: 2, broken: 2, notChecked: 0 }, rows: [{ target: { check: 'broken', status: 404 } }, {}] });
    // The page it never got to is not known to be anything
    expect(listAuditLinks(db, first.auditId, `${base}/d`)!.rows[0]!.target).toMatchObject({ check: 'not-checked', status: null });

    const again = AuditWriter.resume(db.getAudit(first.auditId)!, { db })!;
    again.complete(await crawl(again, 20));
    expect(brokenOf(first.auditId).sort()).toEqual([GONE]);
    expect(membersOf(first.auditId)).toEqual(MEMBERS);
    expect(listAuditLinks(db, first.auditId, `${base}/gone`)).toMatchObject({ complete: true, notice: null, counts: { links: 2, pages: 2, broken: 2 } });
    expect(listAuditLinks(db, first.auditId, `${base}/d`)!.rows[0]!.target).toMatchObject({ check: 'ok', status: 200 });
  });
});

describe('an audit without a link list', () => {
  it('says so, everywhere, instead of listing nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seomator-old-links-'));
    writeFileSync(join(dir, 'audits.db'), gunzipSync(readFileSync(new URL('../storage/audits-db/fixtures/audits-8.1.0.db.gz', import.meta.url))));
    const old = AuditsDatabase.open(join(dir, 'audits.db'));
    const current = shared.db;
    const id = '2026-12-25-43351b';
    const page = 'http://127.0.0.1:8851/';
    const oldApi = createServer({ token: 'secret', routes: createLinkRoutes({ db: () => old }) }).server;
    try {
      shared.db = old;
      const says = { stored: false, complete: false, notice: expect.stringMatching(/not stored for this audit: it was stored by an older version \(SEOmator 8\.1\.0\)/) };
      expect(listAuditLinks(old, id, page)).toMatchObject({ ...says, counts: null });
      const address = `http://127.0.0.1:${await listen(oldApi, '127.0.0.1')}/api/audits/${id}/links`;
      for (const ask of [`?url=${encodeURIComponent(page)}`, '/broken']) {
        const response = await fetch(address + ask, { headers: { 'x-seomator-token': 'secret' } });
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject(says);
      }
      for (const [target, options] of [[page, { audit: id }], [id, { broken: true }]] as const) {
        const asJson = await cli(target, options);
        expect(JSON.parse(asJson.out)).toMatchObject(says);
        expect(asJson.code).toBeUndefined();
        const table = await cli(target, { ...options, format: 'table' });
        expect(table.out).toContain('stored by an older version');
        expect(table.code).toBeUndefined();
        // A file could only say "no links"
        const csv = await cli(target, { ...options, format: 'csv' });
        expect(csv).toMatchObject({ out: '', code: 2 });
        expect(csv.err).toContain('stored by an older version');
      }
    } finally {
      shared.db = current;
      oldApi.close();
      old.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
