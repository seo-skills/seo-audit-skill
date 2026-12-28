/**
 * Findings of the link rules whose claim was false for the page, or could not
 * be known from what the audit had read.
 */
import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { createAuditContext, type FetchResult } from '../../crawler/fetcher.js';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import type { AuditContext, AuditRule, InboundEdge, LinkInfo, RuleResult } from '../../types.js';
import { anchorTextRule } from './anchor-text.js';
import { chromeInboundRule } from './chrome-inbound.js';
import { depthRule } from './depth.js';
import { deadEndPagesRule } from './dead-end-pages.js';
import { inboundAnchorTextRule } from './inbound-anchor-text.js';
import { internalPresentRule } from './internal-present.js';
import { invalidLinksRule } from './invalid-links.js';
import { nonHttpProtocolRule } from './non-http-protocol.js';
import { orphanPagesRule } from './orphan-pages.js';
import { redirectChainsRule } from './redirect-chains.js';

const HOME = 'https://shop.test/';
const run = async (rule: AuditRule, context: AuditContext): Promise<RuleResult> => rule.run(context);

/** A page as the crawler reads it */
function page(url: string, html: string): AuditContext {
  const fetched = { html, $: cheerio.load(html), headers: {}, statusCode: 200, responseTime: 1 } as FetchResult;
  return createAuditContext(url, fetched);
}

const link = (href: string, isInternal: boolean, text = 'x'): LinkInfo => ({ href, text, isInternal, isNoFollow: false });

describe('links-inbound-anchor-text: pages whose links say nothing by design', () => {
  /** One page linked only as "2" */
  async function linkedAs2(url: string, head = ''): Promise<AuditContext> {
    const { site, contexts } = await createTestSite([
      { url: HOME, html: '<h1>Shop</h1>' },
      { url, html: `<head>${head}</head><h1>Page</h1>` },
      { url: 'https://shop.test/other', html: '<h1>Other</h1>' },
    ]);
    const edge: InboundEdge = { from: HOME, nofollow: false, anchor: '2', chrome: true };
    site.inboundEdgesByUrl = new Map([[url, [edge]]]);
    return contexts.get(url)!;
  }

  it('leaves out /blog/2 when the page says that the number counts pages, and only then', async () => {
    const paged = await linkedAs2('https://shop.test/blog/2', '<link rel="prev" href="/blog">');
    expect(await run(inboundAnchorTextRule, paged)).toMatchObject({ status: 'pass', message: expect.stringContaining('a series') });
    expect((await run(inboundAnchorTextRule, await linkedAs2('https://shop.test/product/2'))).status).toBe('warn');
  });

  it('does not judge a noindex page, nor one canonicalised elsewhere', async () => {
    const noindex = await linkedAs2('https://shop.test/clone', '<meta name="robots" content="noindex">');
    expect(await run(inboundAnchorTextRule, noindex)).toMatchObject({ status: 'not-measured', message: expect.stringContaining('noindex') });
    const copy = await linkedAs2('https://shop.test/copy', '<link rel="canonical" href="https://shop.test/other">');
    expect(await run(inboundAnchorTextRule, copy)).toMatchObject({ status: 'not-measured', message: expect.stringContaining('https://shop.test/other') });
  });

  it('does not take a place in a topic for a page of a series', async () => {
    const { site, contexts } = await createTestSite([
      { url: HOME, html: '' },
      { url: 'https://shop.test/topic/107', html: '' },
      { url: 'https://shop.test/topic/107/2', html: '<head><link rel="canonical" href="/topic/107"></head>' },
    ]);
    site.inboundEdgesByUrl = new Map([['https://shop.test/topic/107/2', [{ from: HOME, nofollow: false, anchor: 'Reply', chrome: true }]]]);
    expect(await run(chromeInboundRule, contexts.get('https://shop.test/topic/107/2')!)).toMatchObject({ status: 'not-measured' });
  });
});

describe('links-orphan-pages: a page that names another as its canonical', () => {
  it('is not judged: the other page is the one to link to', async () => {
    const { contexts } = await createTestSite([
      { url: HOME, html: '' },
      { url: 'https://shop.test/list', html: '<h1>List</h1>' },
      { url: 'https://shop.test/list?page=1', html: '<head><link rel="canonical" href="https://shop.test/list"></head>' },
    ]);
    expect(await run(orphanPagesRule, contexts.get('https://shop.test/list?page=1')!)).toMatchObject({
      status: 'not-measured',
      message: expect.stringContaining('https://shop.test/list as its canonical'),
      details: { inboundLinkCount: 0 },
    });
    expect((await run(orphanPagesRule, contexts.get('https://shop.test/list')!)).status).toBe('fail');
  });
});

describe('links-anchor-text: a word that is the name of the target', () => {
  const PAGE = 'https://shop.test/ui-kit';
  const judge = (html: string) => run(anchorTextRule, page(PAGE, html));

  it('passes "Page" to /components/page and to a heading that reads "Page"', async () => {
    expect((await judge('<a href="/ui-kit/components/page">Page</a>')).status).toBe('pass');
    expect((await judge('<a href="#p1">Page</a><h2 id="p1">Page</h2>')).status).toBe('pass');
  });

  it('still flags the word when it is no name, and "More" to /more', async () => {
    expect((await judge('<a href="/ui-kit/components/table">Page</a>')).status).toBe('warn');
    expect((await judge('<a href="#p1">Page</a><h2 id="p1">Tables</h2>')).status).toBe('warn');
    expect((await judge('<a href="/more">More</a>')).details).toMatchObject({ issueCount: 1 });
  });
});

describe('links-redirect-chains: sign in with another account', () => {
  const FROM = 'https://shop.test/login/partner-initiate';
  async function judge(status: number, to = 'https://accounts.partner.test/v3/signin/identifier?state=f650'): Promise<RuleResult> {
    const context = createTestContext('', { url: HOME, links: [link(FROM, true)] });
    context.site = {
      entryUrl: HOME, pageCount: 1, depthByUrl: new Map(), inboundLinksByUrl: new Map(), outboundLinksByUrl: new Map(), normalize: (url: string) => url,
      formStatus: new Map([[FROM, { status, location: to }], [to, { status: 200 }]]),
    };
    return run(redirectChainsRule, context);
  }

  it('leaves out a temporary redirect to the sign-in of another host, and counts a permanent one', async () => {
    expect(await judge(302)).toMatchObject({ status: 'pass', details: { redirectedForThisVisit: 1 } });
    expect((await judge(301)).status).toBe('warn');
    expect((await judge(302, 'https://shop.test/account/login')).status).toBe('warn');
  });
});

describe('links-dead-end-pages and links-internal-present: a shell a script fills', () => {
  const SHELL = '<body><noscript>You need to enable JavaScript to sign in.</noscript><div id="root"></div><script src="/app.js"></script></body>';
  const TEXT = `<body><p>${'Words that the server sent with the page. '.repeat(20)}</p><script src="/app.js"></script></body>`;

  for (const rule of [deadEndPagesRule, internalPresentRule]) {
    it(`${rule.id} waits for a render`, async () => {
      expect(await run(rule, page(HOME, SHELL))).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
      expect((await run(rule, page(HOME, TEXT))).status).toBe('warn');
      expect((await run(rule, { ...page(HOME, SHELL), rendered$: cheerio.load(TEXT) })).status).toBe('warn');
    });
  }
});

describe('a misspelt http(s) scheme', () => {
  it('is named once, by links-invalid', async () => {
    for (const scheme of ['ttps', 'httpshttps']) {
      const context = page(HOME, `<a href="${scheme}://fonts.example/a">Font</a><a href="ftp://files.example/b">File</a>`);
      expect(context.links.map(({ href }) => href)).toEqual(['ftp://files.example/b']);
      const invalid = await run(invalidLinksRule, context);
      expect(invalid.message).toBe(`1 link leads to no page: 1 with http(s) misspelt ("${scheme}:")`);
      expect(await run(nonHttpProtocolRule, context)).toMatchObject({ status: 'warn', details: { nonHttpLinkCount: 1, protocols: ['ftp'] } });
      expect(await run(nonHttpProtocolRule, page(HOME, `<a href="${scheme}://fonts.example/a">Font</a>`))).toMatchObject({ status: 'pass', details: { misspeltLinks: 1 } });
    }
  });
});

describe('links-depth: a host no link leads to from the start page', () => {
  it('is measured from its own home page', async () => {
    const at = (path: string) => `https://themes.shop.test${path}`;
    const paths = ['/', '/a', '/b', '/c', '/d'];
    const { site, contexts } = await createTestSite([{ url: HOME, html: '' }, ...paths.map((path) => ({ url: at(path), html: '' })), { url: at('/lost'), html: '' }]);
    site.depthByUrl.set(HOME, 0);
    site.inboundEdgesByUrl = new Map(paths.slice(1).map((path, i) => [at(path), [{ from: at(paths[i]!), nofollow: false, anchor: 'x' }]]));
    const judge = (path: string) => run(depthRule, contexts.get(at(path))!);
    expect(await judge('/d')).toMatchObject({ status: 'warn', message: expect.stringContaining('4 clicks from the home page of themes.shop.test'), details: { depthOnHost: 4 } });
    expect(await judge('/')).toMatchObject({ status: 'pass', message: expect.stringContaining('no followed link leads to') });
    expect((await judge('/lost')).status).toBe('not-measured');
  });
});
