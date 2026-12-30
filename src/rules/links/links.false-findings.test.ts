/**
 * Findings of the link rules whose claim was false for the page, or could not
 * be known from what the audit had read.
 */
import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { createAuditContext, type FetchResult } from '../../crawler/fetcher.js';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import type { AuditContext, AuditRule, InboundEdge, LinkInfo, RuleResult, UrlInfo } from '../../types.js';
import { anchorTextRule } from './anchor-text.js';
import { brokenInternalRule } from './broken-internal.js';
import { chromeInboundRule } from './chrome-inbound.js';
import { depthRule } from './depth.js';
import { deadEndPagesRule } from './dead-end-pages.js';
import { externalRedirectRule } from './external-redirect.js';
import { externalValidRule } from './external-valid.js';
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

describe('links-external-redirect: where a link ended is not always its new address', () => {
  function redirected(from: string, to: string, pageUrl = HOME): Promise<RuleResult> {
    const results = new Map([[from, { url: from, status: 200, finalUrl: to, verdict: 'ok', headers: {}, contentType: null, contentLength: null } as UrlInfo]]);
    const externalLinks = { enabled: true, results, notChecked: new Set<string>(), linkedFrom: new Map() };
    return run(externalRedirectRule, createTestContext('', { url: pageUrl, links: [link(from, false)], externalLinks }));
  }

  it('leaves permanent share addresses as they are, but not general shorteners', async () => {
    const video = await redirected('https://youtu.be/abc', 'https://www.youtube.com/watch?v=abc&feature=youtu.be');
    expect(video).toMatchObject({ status: 'pass', details: { shareAddresses: 1 }, message: expect.stringContaining('permanent share address') });
    expect((await redirected('https://doi.org/10.1/x', 'https://journal.example/x')).status).toBe('pass');
    expect((await redirected('https://bit.ly/abc', 'https://journal.example/x')).status).toBe('warn');
  });

  it('knows a share form that carries the page without its query', async () => {
    const from = 'https://social.example/sharer.php?u=https://shop.test/post';
    const to = 'https://social.example/share_channel/?link=https%3A%2F%2Fshop.test%2Fpost';
    expect((await redirected(from, to, 'https://shop.test/post?ref=help')).status).toBe('pass');
    expect((await redirected(from, to, 'https://shop.test/another?ref=help')).status).toBe('warn');
  });

  it('does not call a last slash a move where the site turned the check away', async () => {
    const answered = (status: number, verdict: string, to: string) => {
      const from = 'https://social.example/in/jane/';
      const results = new Map([[from, { url: from, status, finalUrl: to, verdict, headers: {}, contentType: null, contentLength: null } as UrlInfo]]);
      return run(externalRedirectRule, createTestContext('', { url: HOME, links: [link(from, false)], externalLinks: { enabled: true, results, notChecked: new Set<string>(), linkedFrom: new Map() } }));
    };
    expect(await answered(999, 'blocked', 'https://social.example/in/jane')).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    // One that answered, and one that moved elsewhere before it refused, are told
    expect((await answered(200, 'ok', 'https://social.example/in/jane')).status).toBe('warn');
    expect((await answered(403, 'blocked', 'https://social.example/people/jane')).status).toBe('warn');
  });

  it('never offers an error page or a bot check as the new address', async () => {
    for (const to of ['https://data.example/human-test/continue?return=x', 'https://data.example/html/error/maintenance.html', 'https://data.example/Home/ErrorPage?code=405']) {
      const result = await redirected('https://data.example/report', to);
      expect(result, to).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', details: { redirectedToErrorPage: 1 } });
    }
    // An article about errors that moved is an address like any other
    expect((await redirected('https://docs.example/errors/old', 'https://docs.example/errors/new')).status).toBe('warn');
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

describe('links-external-valid: a server error is not a page that is gone', () => {
  async function judge(status: number): Promise<RuleResult> {
    const url = 'https://partner.example/';
    const results = new Map([[url, { url, status, finalUrl: url, verdict: 'broken', headers: {}, contentType: null, contentLength: null } as UrlInfo]]);
    return run(externalValidRule, createTestContext('', { url: HOME, links: [link(url, false)], externalLinks: { enabled: true, results, notChecked: new Set(), linkedFrom: new Map() } }));
  }

  it('says which of the two it is', async () => {
    const error = await judge(500);
    expect(error).toMatchObject({ status: 'warn', details: { brokenLinks: [{ reason: 'HTTP 500 (server error)' }] } });
    expect(error.details!.recommendation).not.toContain('no longer exist');
    expect((await judge(404)).details!.recommendation).toBe('Update or remove links to pages that no longer exist.');
  });
});

describe('links-broken-internal: a host that does not exist', () => {
  it('is broken, and a timeout is not', async () => {
    const DEAD = 'https://old.shop.test/';
    const judge = (failure: string) =>
      run(brokenInternalRule, createTestContext('', {
        url: HOME,
        links: [link(DEAD, true)],
        site: {
          entryUrl: HOME, pageCount: 1, depthByUrl: new Map(), inboundLinksByUrl: new Map(), outboundLinksByUrl: new Map(), normalize: (url: string) => url,
          formStatus: new Map([[DEAD, { status: 0, failure, finalStatus: 0 }]]),
        },
      }));
    expect(await judge('dns')).toMatchObject({ status: 'fail', details: { brokenLinks: [{ href: DEAD, reason: 'domain does not resolve' }] } });
    expect((await judge('refused')).status).toBe('fail');
    expect((await judge('timeout')).status).toBe('not-measured');
  });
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
