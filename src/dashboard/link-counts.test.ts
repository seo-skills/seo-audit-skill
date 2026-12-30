/**
 * What a "link in" is, counted by hand on a small site and then asked of every
 * surface: a link on another page, each page once whatever URLs redirect to
 * it, with canonicals, redirects and links arriving through one kept apart.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import '../rules/loader.js';
import { Auditor } from '../audit/auditor.js';
import { AuditWriter } from '../storage/audit-writer.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { asBeforeRedirectRows, saveLinkedAudit, tempDatabase } from '../storage/audits-db/test-fixtures.js';
import { computeLinkScores } from '../site/link-score.js';
import { createTestSite } from '../testing/test-context.js';
import { linkingPageCount, repeatedRecords } from '../site/redirect-aliases.js';
import { auditsLinkingTo, listAuditLinks, listBrokenLinks } from './links.js';
import { getPageDetail, listAuditPages } from './pages.js';
import { listDuplicateGroups } from './site-views.js';

const shared = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock('../storage/index.js', async (original) => ({
  ...(await original<typeof import('../storage/index.js')>()),
  getAuditsDatabase: () => shared.db,
  closeAuditsDatabase: () => {},
}));
const { runLinks } = await import('../commands/links.js');

let server: http.Server;
let db: AuditsDatabase;
let cleanup: () => void;
let at: string;
let auditId: string;

/** `/old` leads to `/page`, `/blog-old` to `/blog` */
const MOVED: Record<string, string> = { '/old': '/page', '/blog-old': '/blog' };
const pagesOf = (): Record<string, string> => ({
  '/': '<a href="/page">Page</a><a href="/page"><img src="/x.png" alt="Again"></a><a href="/blog">Blog</a><a href="/old">Old name</a><a href="/blog-old">Old blog</a><a href="/variant">Variant</a>',
  '/page': '<a href="/page#top">Top</a><a href="/gone">Gone</a><a href="/">Home</a>',
  '/blog': '<a href="/page" rel="nofollow">Page</a><a href="/gone">Gone</a><a href="/gone">Gone too</a><a href="/old">By its old name</a><a href="https://elsewhere.invalid/dead">Out</a>',
  '/variant': `<link rel="canonical" href="${at}/page"><p>Same as the page</p>`,
});

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = req.url ?? '';
    if (MOVED[url]) return void res.writeHead(301, { location: MOVED[url] }).end();
    const body = pagesOf()[url];
    res.writeHead(body ? 200 : 404, { 'content-type': 'text/html' }).end(`<!doctype html><html lang="en"><title>${url}</title><body>${body ?? '<a href="/gone">This page</a>'}</body></html>`);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  ({ db, cleanup } = tempDatabase());
  shared.db = db;
  // As stored before a URL that redirects stopped repeating the page's links, which the counts must still leave out
  auditId = asBeforeRedirectRows(db, await crawl());
}, 60_000);
afterAll(() => {
  server?.close();
  cleanup?.();
});

async function crawl(): Promise<string> {
  const writer = AuditWriter.begin(`${at}/`, { db });
  const auditor = new Auditor({ perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false }, recorder: writer });
  return writer.complete(await auditor.auditWithCrawl(`${at}/`, 20, 1)).auditId;
}

const inTo = (path: string, query = {}) => listAuditLinks(db, auditId, at + path, query)!;
const rowsOf = (path: string, query = {}) => inTo(path, { limit: -1, ...query }).rows.map(({ source, target, type }) => [source.url.slice(at.length), target.url.slice(at.length), type]);

async function cli(target: string, options: object) {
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
    await runLinks(target, { format: 'table', ...options });
    return { out: out.join(''), err: err.join('\n'), code: process.exitCode };
  } finally {
    process.exitCode = before;
    spies.forEach((spy) => spy.mockRestore());
  }
}

describe('links in', () => {
  it('are links on other pages, each page once, with what else leads there apart', () => {
    const { counts, total } = inTo('/page');
    // Two on "/", one on "/blog"; "/blog-old" repeats that one, "/old" is the page itself
    expect(counts).toMatchObject({ links: 3, pages: 2, followed: 2, nofollow: 1, internal: 3, broken: 0 });
    expect(counts).toMatchObject({ canonicals: 1, redirects: 1, viaRedirects: { links: 2, pages: 2 }, self: 1, repeated: 2, listed: 5, listedBroken: 0 });
    expect(total).toBe(counts!.listed);
    expect(rowsOf('/page').sort()).toEqual([['/', '/page', 'image'], ['/', '/page', 'link'], ['/blog', '/page', 'link'], ['/old', '/page', 'redirect'], ['/variant', '/page', 'canonical']]);
  });

  it('can be listed with each of those', () => {
    expect(rowsOf('/page', { viaRedirects: true }).filter(([, to]) => to === '/old').sort()).toEqual([['/', '/old', 'link'], ['/blog', '/old', 'link']]);
    expect(rowsOf('/page', { repeated: true })).toHaveLength(7);
    expect(rowsOf('/page', { self: true }).filter(([from]) => from === '/page')).toEqual([['/page', '/page', 'link']]);
    // A link to the old address is a link in for the old address
    expect(inTo('/old').counts).toMatchObject({ links: 2, pages: 2, viaRedirects: { links: 0 }, repeated: 1 });
  });

  it('are the same number in the page list, the page, the links and the broken list', () => {
    for (const page of db.listPages(db.getAudit(auditId)!.id, { limit: -1 }).pages) {
      const { counts } = listAuditLinks(db, auditId, page.url)!;
      expect([page.url, page.inlinks], page.url).toEqual([page.url, counts!.pages]);
      expect(getPageDetail(db, auditId, page.url)!.page!.inlinks).toBe(counts!.pages);
    }
    const broken = listBrokenLinks(db, auditId)!;
    const gone = broken.rows.find(({ target }) => target.url === `${at}/gone`)!;
    const { counts } = inTo('/gone');
    expect(gone).toMatchObject({ links: 3, pages: 2, canonicals: 0, redirects: 0, self: 1, repeated: 3, carriers: 2 });
    expect(counts).toMatchObject({ links: gone.links, pages: gone.pages, self: gone.self, repeated: gone.repeated });
    expect(gone.sources.map(({ url }) => url.slice(at.length)).sort()).toEqual(['/blog', '/page']);
  });

  it('say so in the terminal, each with the option that lists it', async () => {
    const { out } = await cli(`${at}/page`, { audit: auditId });
    expect(out).toContain('3 links from 2 pages');
    expect(out).toContain('1 link to itself left out (--self)');
    expect(out).toContain('1 page names it as canonical');
    expect(out).toContain('1 URL redirects here');
    expect(out).toContain('2 links from 2 pages to a URL that redirects here (--via-redirects)');
    expect(out).toContain('(--repeated)');
    expect((await cli(auditId, { broken: true })).out).toMatch(/3 links on 2 pages/);
  });

  it('do not change the Link Score, which folds a URL that redirects into its page', async () => {
    const link = (to: string) => `<a href="https://x.test${to}">to ${to}</a>`;
    const pages = [
      { url: 'https://x.test/', html: link('/a') + link('/b') },
      { url: 'https://x.test/a', html: link('/b') },
      { url: 'https://x.test/b', html: link('/') },
    ];
    const old = { url: 'https://x.test/old-a', html: link('/b'), redirectsTo: 'https://x.test/a' };
    const scoresOf = async (list: typeof pages) => {
      const { site, contexts } = await createTestSite(list);
      const edges = [...contexts.values()].flatMap((context) => [...context.html.matchAll(/href="([^"]+)"/g)].map(([, to]) => ({ from: context.url, to: to! })));
      site.inboundEdgesByUrl = new Map(edges.map(({ to }) => [to, edges.filter((edge) => edge.to === to).map(({ from }) => ({ from, nofollow: false, anchor: '' }))]));
      return Object.fromEntries(computeLinkScores(site));
    };
    expect(await scoresOf([...pages, old])).toEqual(await scoresOf(pages));
  });

  it('count the one URL that stands in for a page the crawl did not fetch', () => {
    const site = (pages: string[], linkers: string[]) =>
      ({
        normalize: (url: string) => url,
        redirectTargetByUrl: new Map([['old', 'new'], ['older', 'new']]),
        pages: new Map(pages.map((url) => [url, { statusCode: 200 }])),
        inboundLinksByUrl: new Map([['x', new Set(linkers)], ['new', new Set(linkers)]]),
      }) as never;
    expect([...repeatedRecords(site(['old', 'older', 'new'], []))].sort()).toEqual(['old', 'older']);
    expect(linkingPageCount(site(['old', 'older', 'new', 'x'], ['old', 'older', 'new']), 'x')).toBe(1);
    const unread = site(['old', 'older', 'x'], ['old', 'older']);
    expect(linkingPageCount(unread, 'x')).toBe(1);
    // It is that page, so its link to it is the page's own
    expect(linkingPageCount(unread, 'new')).toBe(0);
  });
});

describe('an audit whose inlinks were stored under the older count', () => {
  it('keeps them, and says so wherever they are shown', async () => {
    const id = await crawl();
    const raw = db.getDb();
    raw.prepare('UPDATE audits SET link_counts = NULL WHERE audit_id = ?').run(id);
    raw.prepare("UPDATE audit_pages SET inlinks = 4 WHERE url LIKE '%/page' AND audit_id = (SELECT id FROM audits WHERE audit_id = ?)").run(id);
    const said = expect.stringContaining('can be too high');
    expect(listAuditPages(db, id)).toMatchObject({ notice: said });
    expect(getPageDetail(db, id, `${at}/page`)).toMatchObject({ notice: said, page: { inlinks: 4 } });
    expect(listDuplicateGroups(db, id)).toMatchObject({ notice: said });
    // The links themselves were stored whole, so those are counted as now
    expect(listAuditLinks(db, id, `${at}/page`)).toMatchObject({ notice: null, counts: { links: 3, pages: 2 } });
    expect(listAuditPages(db, auditId)!.notice).toBeNull();
    db.deleteAudit(id);
  });
});

describe('who links to a URL of another site', () => {
  const dead = 'https://elsewhere.invalid/dead';

  it('is answered from the latest audit that links to it', async () => {
    const { out, code } = await cli(dead, {});
    expect(code).toBeUndefined();
    expect(out).toContain('1 link from 1 page');
    expect(out).toContain('/blog');
    expect(auditsLinkingTo(db, dead)).toMatchObject({ latest: [{ auditId, domain: new URL(at).host }], older: null });
  });

  it('can be asked of one site by name', async () => {
    expect(JSON.parse((await cli(dead, { audit: '127.0.0.1', format: 'json' })).out)).toMatchObject({ auditId, counts: { links: 1, pages: 1 } });
  });

  it('names --audit when nothing stored links to it, and the older audit that did', async () => {
    const never = await cli('https://nobody.invalid/x', {});
    expect(never.code).toBe(2);
    expect(never.err).toContain('none that links to it');
    expect(never.err).toContain('--audit example.com');
    const newer = saveLinkedAudit(db, `${at}/`);
    db.getDb().prepare("UPDATE audits SET started_at = '2099-01-01T00:00:00.000Z' WHERE audit_id = ?").run(newer);
    const before = await cli(dead, {});
    expect(before.code).toBe(2);
    expect(before.err).toContain(`--audit ${auditId}`);
    db.deleteAudit(newer);
  });
});
