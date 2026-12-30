/**
 * One meaning for "links in": what the inbound rules count on a page is what
 * its link list and the page list's `inlinks` count, on a site with redirect
 * chains, followed and nofollow links side by side and links repeated on a page.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import '../loader.js';
import { Auditor } from '../../audit/auditor.js';
import { AuditWriter } from '../../storage/audit-writer.js';
import type { AuditsDatabase } from '../../storage/audits-db/index.js';
import { tempDatabase } from '../../storage/audits-db/test-fixtures.js';
import { listAuditLinks } from '../../dashboard/links.js';
import type { DiscoverySource, RuleResult } from '../../types.js';
import { orphanPagesRule } from './orphan-pages.js';
import { paginationIsolatedRule } from '../crawl/pagination-isolated.js';
import { crawlIsolatedUrlRule } from '../crawl/isolated-url.js';
import { createTestSite } from '../../testing/test-context.js';

/** Three URLs lead to `/hub`, one after the other; `/only` is linked by its old name alone; `/two` names its old one as canonical */
const MOVED: Record<string, string> = { '/h1': '/hub', '/h2': '/h1', '/h3': '/h2', '/only-old': '/only', '/two-old': '/two' };
const CANONICAL: Record<string, string> = { '/only': '/only', '/two': '/two-old' };
const PAGES: Record<string, string> = {
  '/': '<a href="/hub">The hub</a><a href="/h1">One hop</a><a href="/h2">Two hops</a><a href="/h3">Three hops</a><a href="/only-old">Only page</a><a href="/target" rel="nofollow">Target</a><a href="/two">Second</a><a href="/two-old">Second, old name</a>',
  '/hub': '<nav><a href="/target">Target</a><a href="/foot">Imprint</a></nav><a href="/target">Target again</a><a href="/hub" rel="nofollow">Itself</a><a href="/leaf">Leaf</a>',
  '/two': '<a href="/leaf">Leaf</a><a href="/leaf">Leaf twice</a><a href="/target" rel="sponsored">Sponsored</a>',
  '/only': '<a href="/only">Itself</a><a href="/lone">Lone page</a>',
  '/target': '', '/foot': '', '/leaf': '', '/lone': '',
};

let server: http.Server;
let db: AuditsDatabase;
let cleanup: () => void;
let at: string;
let auditId: string;
let results: RuleResult[];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = req.url ?? '';
    if (MOVED[url]) return void res.writeHead(301, { location: MOVED[url] }).end();
    const body = PAGES[url];
    res.writeHead(body === undefined ? 404 : 200, { 'content-type': 'text/html' }).end(
      `<!doctype html><html lang="en"><head><title>${url}</title>${CANONICAL[url] ? `<link rel="canonical" href="${at}${CANONICAL[url]}">` : ''}</head><body>${body ?? ''}<p>Page ${url}</p></body></html>`
    );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  ({ db, cleanup } = tempDatabase());
  const writer = AuditWriter.begin(`${at}/`, { db });
  const auditor = new Auditor({ perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false }, includePassed: true, recorder: writer });
  const result = await auditor.auditWithCrawl(`${at}/`, 30, 1);
  results = result.categoryResults.flatMap((category) => category.results);
  auditId = writer.complete(result).auditId;
}, 60_000);
afterAll(() => {
  server?.close();
  cleanup?.();
});

const of = (ruleId: string, path: string) => results.find((result) => result.ruleId === ruleId && result.details?.pageUrl === at + path)!;

describe('the inbound rules', () => {
  it('count a link once, however many URLs redirect to the page that carries it', () => {
    // One nofollow on "/", two on "/hub", one sponsored on "/two"
    expect(of('links-inbound-mixed-follow', '/target')).toMatchObject({ status: 'warn', message: 'Receives both followed (3) and nofollowed (1) internal links' });
    expect(of('links-chrome-inbound', '/foot')).toMatchObject({ status: 'warn', details: { inbound: 1 } });
    expect(of('links-inbound-anchor-text', '/leaf').details).toMatchObject({ followedInboundCount: 3 });
    expect(of('links-orphan-pages', '/leaf').message).toBe('2 internal pages link here');
    // A page's own link, read again under its old names, is no link in
    expect(of('links-inbound-mixed-follow', '/hub')).toMatchObject({ status: 'pass', details: { inboundEdgeCount: 1, nofollowCount: 0 } });
  });

  it('count what the link list and the page list count, on every page', () => {
    const { pages } = db.listPages(db.getAudit(auditId)!.id, { limit: -1 });
    let checked = 0;
    for (const { url, inlinks, statusCode } of pages) {
      if (statusCode !== 200) continue;
      const path = url.slice(at.length);
      const { links, pages: linking, nofollow } = listAuditLinks(db, auditId, url)!.counts!;
      expect(inlinks, path).toBe(linking);
      // The page a URL redirects to is judged under its own address
      if (path === '/' || MOVED[path]) continue;
      for (const id of ['links-inbound-all-nofollow', 'links-inbound-mixed-follow', 'links-inbound-low-quality']) {
        const { inboundEdgeCount = 0, nofollowCount = 0 } = of(id, path).details as Record<string, number>;
        expect([inboundEdgeCount, nofollowCount], `${id} ${path}`).toEqual([links, nofollow]);
      }
      expect(of('links-inbound-anchor-text', path).details!.followedInboundCount ?? 0, path).toBe(links - nofollow);
      expect(of('links-chrome-inbound', path).details!.inbound, path).toBe(links);
      expect(of('crawl-isolated-url', path).details!.inboundLinkerCount, path).toBe(linking);
      checked++;
    }
    expect(checked).toBe(Object.keys(PAGES).length - 1);
  });

  it('say how many links arrive through a redirect, where those are judged too', () => {
    expect(of('links-weak-inbound', '/hub')).toMatchObject({ status: 'warn', message: 'Only one page of the crawl links here with a followed internal link', details: { followed: 4, throughRedirects: 3 } });
    expect(of('links-weak-inbound', '/leaf').details).not.toHaveProperty('throughRedirects');
    // Linked by its old name alone: the one link there is names another address, which is worth saying
    expect(of('links-weak-inbound', '/only')).toMatchObject({ status: 'warn', message: 'Only one page of the crawl links here with a followed internal link, through a URL that redirects here', details: { followed: 1, throughRedirects: 1 } });
  });

  it('do not take a page for one canonicalised elsewhere because of a URL that redirects to it', () => {
    // "/only-old" repeats the link of "/only", and names "/only" as canonical
    expect(of('links-inbound-low-quality', '/lone')).toMatchObject({ status: 'pass', details: { canonicalizedSourceCount: 0, equityPassingCount: 1 } });
    // The canonical of "/two" is an address that leads back to it
    expect(of('links-inbound-low-quality', '/leaf')).toMatchObject({ status: 'pass', details: { canonicalizedSourceCount: 0, equityPassingCount: 3 } });
  });
});

describe('on a page with links under its own address and under an old one', () => {
  const [home, page, old, away] = ['https://x.test/', 'https://x.test/new', 'https://x.test/old', 'https://x.test/away'];
  it('the count of linking pages says how many come only through the redirect', async () => {
    const { site, contexts } = await createTestSite([{ url: home, html: '' }, { url: page, html: '' }, { url: old, html: '', redirectsTo: page }, { url: away, html: '' }]);
    const linked = async (byItsOwn: string[], byItsOld: string[]) => {
      site.inboundLinksByUrl = new Map([[page, new Set(byItsOwn)], [old, new Set(byItsOld)]]);
      return orphanPagesRule.run(contexts.get(page)!);
    };
    // The first page names both addresses, so only the other depends on the redirect
    expect(await linked([home], [home, away])).toMatchObject({ status: 'pass', message: '2 internal pages link here, 1 of them only through a URL that redirects here', details: { inboundLinkCount: 2, throughRedirects: 1 } });
    expect((await linked([home, away], [away])).message).toBe('2 internal pages link here');
  });
});

describe('on a page only an isolated page links to', () => {
  it('the isolation check names that page once, and not the URLs that redirect to it', async () => {
    const [home, lonely, alias, leaf] = ['https://x.test/', 'https://x.test/lonely', 'https://x.test/lonely-old', 'https://x.test/leaf'];
    const { site, contexts } = await createTestSite([{ url: home, html: '' }, { url: alias, html: '', redirectsTo: lonely }, { url: lonely, html: '' }, { url: leaf, html: '' }]);
    site.inboundLinksByUrl = new Map([[leaf, new Set([alias, lonely])]]);
    site.discoverySourceByUrl = new Map<string, Set<DiscoverySource>>([[home, new Set(['entry'] as const)], [alias, new Set(['sitemap'] as const)], [lonely, new Set(['sitemap'] as const)], [leaf, new Set(['link'] as const)]]);
    expect(await crawlIsolatedUrlRule.run(contexts.get(leaf)!)).toMatchObject({ status: 'fail', message: `URL is only linked from other isolated URLs: ${lonely}`, details: { inboundLinkers: [lonely] } });
  });
});

describe('on a page linked only under a URL that redirects to it', () => {
  const page = 'https://x.test/list?page=2';
  const old = 'https://x.test/old?page=2';
  async function contextOf() {
    const { site, contexts } = await createTestSite([
      { url: 'https://x.test/', html: '' },
      { url: page, html: '' },
      { url: old, html: '', redirectsTo: page },
    ]);
    site.inboundLinksByUrl = new Map([[page, new Set([old])], [old, new Set(['https://x.test/'])]]);
    site.discoverySourceByUrl = new Map([[page, new Set(['link'] as const)], [old, new Set(['link'] as const)]]);
    return contexts.get(page)!;
  }

  it('the pagination and isolation checks keep their verdict and count no page', async () => {
    const context = await contextOf();
    expect(await paginationIsolatedRule.run(context)).toMatchObject({ status: 'pass', message: 'Paginated URL is linked under a URL that redirects to it', details: { inboundLinkCount: 0 } });
    expect(await crawlIsolatedUrlRule.run(context)).toMatchObject({ status: 'pass', details: { inboundLinkerCount: 0 } });
  });
});
