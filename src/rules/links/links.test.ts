import { describe, it, expect, vi, afterEach } from 'vitest';
import { nonHttpProtocolRule } from './non-http-protocol.js';
import { nofollowInternalRule } from './nofollow-internal.js';
import { inboundAllNofollowRule } from './inbound-all-nofollow.js';
import { inboundMixedFollowRule } from './inbound-mixed-follow.js';
import { inboundLowQualityRule } from './inbound-low-quality.js';
import { inboundAnchorTextRule } from './inbound-anchor-text.js';
import { avoidableRedirectRule, formOnlyChanges } from './avoidable-redirect.js';
import { redirectChainsRule } from './redirect-chains.js';
import { redirectTypeRule } from '../redirect/type.js';
import { brokenRedirectRule } from '../redirect/broken.js';
import { UrlFilter } from '../../crawler/url-filter.js';
import { hrefProblem, malformedHrefRule } from './malformed-href.js';
import { externalRedirectRule } from './external-redirect.js';
import { EXTERNAL_LINKS_DISABLED } from '../../site/external-links.js';
import type { UrlInfo } from '../../net/url-service.js';
import { UrlService } from '../../net/url-service.js';
import type { AuditContext, ExternalLinkCheck, InboundEdge, LinkInfo, SiteContext, SitePageInfo, UrlObservation } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { localFileRule } from './local-file.js';
import { nofollowAppropriateRule } from './nofollow-appropriate.js';
import { localhostRule } from './localhost.js';
import { anchorTextRule } from './anchor-text.js';
import { onclickRule } from './onclick.js';

// Helper to create minimal AuditContext
function createContext(html: string): AuditContext {
  return createTestContext(html);
}

describe('nonHttpProtocolRule', () => {
  it('should pass when all links use HTTP(S)', async () => {
    const html = `<html><body>
      <a href="https://example.com/page">Internal</a>
      <a href="https://other.com/">External</a>
      <a href="/relative/path">Relative</a>
      <a href="#fragment">Fragment</a>
    </body></html>`;
    const result = await nonHttpProtocolRule.run(createContext(html));
    expect(result.status).toBe('pass');
  });

  it('should pass for tel: and mailto: links (handled by links-tel-mailto)', async () => {
    const html = `<html><body>
      <a href="tel:+1234567890">Call us</a>
      <a href="mailto:info@example.com">Email us</a>
    </body></html>`;
    const result = await nonHttpProtocolRule.run(createContext(html));
    expect(result.status).toBe('pass');
  });

  it('should pass when there are no links', async () => {
    const result = await nonHttpProtocolRule.run(
      createContext('<html><body><p>No links</p></body></html>')
    );
    expect(result.status).toBe('pass');
    expect(result.details?.totalLinksChecked).toBe(0);
  });

  it('should warn for ftp: links', async () => {
    const html = `<html><body>
      <a href="ftp://files.example.com/archive.zip">Download</a>
    </body></html>`;
    const result = await nonHttpProtocolRule.run(createContext(html));
    expect(result.status).toBe('warn');
    expect(result.details?.nonHttpLinkCount).toBe(1);
    expect(result.details?.protocols).toEqual(['ftp']);
  });

  it('should warn for file:, intent: and chrome: links', async () => {
    const html = `<html><body>
      <a href="file:///Users/dev/report.pdf">Local file</a>
      <a href="intent://scan/#Intent;scheme=zxing;end">Scan</a>
      <a href="chrome://extensions">Extensions</a>
    </body></html>`;
    const result = await nonHttpProtocolRule.run(createContext(html));
    expect(result.status).toBe('warn');
    expect(result.details?.nonHttpLinkCount).toBe(3);
    expect(result.details?.protocols).toEqual(['file', 'intent', 'chrome']);
  });

  it('should not flag javascript: links (covered by links-invalid-links)', async () => {
    const html = `<html><body>
      <a href="javascript:void(0)">Click</a>
    </body></html>`;
    const result = await nonHttpProtocolRule.run(createContext(html));
    expect(result.status).toBe('pass');
  });
});


// --- Inbound link quality rules (crawl-mode, per-edge link data) ---

const TARGET = 'https://example.com/target';
const SRC_A = 'https://example.com/a';
const SRC_B = 'https://example.com/b';

/**
 * Build a minimal SiteContext exposing inboundEdgesByUrl for TARGET.
 *
 * @param edges - Inbound edges pointing at TARGET (empty = nothing links here)
 * @param pages - Optional per-page crawl state for canonical checks
 */
function makeInboundSite(
  edges: InboundEdge[],
  pages?: Map<string, SitePageInfo>
): SiteContext {
  return {
    entryUrl: 'https://example.com/',
    pageCount: 3,
    depthByUrl: new Map(),
    inboundLinksByUrl: new Map(),
    outboundLinksByUrl: new Map(),
    normalize: (u: string) => u,
    pages,
    inboundEdgesByUrl: edges.length > 0 ? new Map([[TARGET, edges]]) : new Map(),
  };
}

function inboundContext(
  edges: InboundEdge[],
  pages?: Map<string, SitePageInfo>
): AuditContext {
  return createTestContext('<html><body></body></html>', {
    url: TARGET,
    site: makeInboundSite(edges, pages),
  });
}

describe('inboundAllNofollowRule', () => {
  it('should report unmeasured without a crawl (no site graph)', async () => {
    const result = await inboundAllNofollowRule.run(createContext('<html></html>'));
    expect(result.weight).toBe(0);
  });

  it('should report unmeasured when the crawl has no per-edge link data', async () => {
    const ctx = createTestContext('<html></html>', {
      url: TARGET,
      site: { ...makeInboundSite([]), inboundEdgesByUrl: undefined },
    });
    const result = await inboundAllNofollowRule.run(ctx);
    expect(result.weight).toBe(0);
  });

  it('should pass when nothing links to the page (links-orphan-pages covers that)', async () => {
    const result = await inboundAllNofollowRule.run(inboundContext([]));
    expect(result.status).toBe('pass');
  });

  it('should warn when every inbound internal link is nofollow', async () => {
    const result = await inboundAllNofollowRule.run(
      inboundContext([
        { from: SRC_A, nofollow: true, anchor: 'A' },
        { from: SRC_B, nofollow: true, anchor: 'B' },
      ])
    );
    expect(result.status).toBe('warn');
    expect(result.details?.nofollowCount).toBe(2);
  });

  it('should pass when at least one inbound link is followed', async () => {
    const result = await inboundAllNofollowRule.run(
      inboundContext([
        { from: SRC_A, nofollow: true, anchor: 'A' },
        { from: SRC_B, nofollow: false, anchor: 'B' },
      ])
    );
    expect(result.status).toBe('pass');
    expect(result.details?.followedCount).toBe(1);
  });
});

describe('inboundMixedFollowRule', () => {
  it('should report unmeasured without a crawl (no site graph)', async () => {
    const result = await inboundMixedFollowRule.run(createContext('<html></html>'));
    expect(result.weight).toBe(0);
  });

  it('should pass when nothing links to the page', async () => {
    const result = await inboundMixedFollowRule.run(inboundContext([]));
    expect(result.status).toBe('pass');
  });

  it('should warn when the page receives both followed and nofollowed links', async () => {
    const result = await inboundMixedFollowRule.run(
      inboundContext([
        { from: SRC_A, nofollow: false, anchor: 'A' },
        { from: SRC_B, nofollow: true, anchor: 'B' },
      ])
    );
    expect(result.status).toBe('warn');
    expect(result.details?.followedCount).toBe(1);
    expect(result.details?.nofollowCount).toBe(1);
  });

  it('should pass when all inbound links are followed', async () => {
    const result = await inboundMixedFollowRule.run(
      inboundContext([
        { from: SRC_A, nofollow: false, anchor: 'A' },
        { from: SRC_B, nofollow: false, anchor: 'B' },
      ])
    );
    expect(result.status).toBe('pass');
  });

  it('should pass when all inbound links are nofollow (links-inbound-all-nofollow covers that)', async () => {
    const result = await inboundMixedFollowRule.run(
      inboundContext([{ from: SRC_A, nofollow: true, anchor: 'A' }])
    );
    expect(result.status).toBe('pass');
  });
});

describe('inboundLowQualityRule', () => {
  it('should report unmeasured without a crawl (no site graph)', async () => {
    const result = await inboundLowQualityRule.run(createContext('<html></html>'));
    expect(result.weight).toBe(0);
  });

  it('should pass when nothing links to the page', async () => {
    const result = await inboundLowQualityRule.run(inboundContext([]));
    expect(result.status).toBe('pass');
  });

  it('should pass when a followed link comes from a self-canonical page', async () => {
    const pages = new Map<string, SitePageInfo>([
      [SRC_A, { statusCode: 200, canonical: SRC_A, noindex: false, nofollow: false, disallowed: false, hreflangOut: {} }],
    ]);
    const result = await inboundLowQualityRule.run(
      inboundContext([{ from: SRC_A, nofollow: false, anchor: 'About us' }], pages)
    );
    expect(result.status).toBe('pass');
    expect(result.details?.equityPassingCount).toBe(1);
  });

  it('should warn when every inbound link is nofollow', async () => {
    const result = await inboundLowQualityRule.run(
      inboundContext([{ from: SRC_A, nofollow: true, anchor: 'A' }])
    );
    expect(result.status).toBe('warn');
    expect(result.details?.equityPassingCount).toBe(0);
  });

  it('should warn when followed links come only from pages canonicalized elsewhere', async () => {
    const pages = new Map<string, SitePageInfo>([
      [SRC_A, { statusCode: 200, canonical: 'https://example.com/canonical-a', noindex: false, nofollow: false, disallowed: false, hreflangOut: {} }],
      [SRC_B, { statusCode: 200, canonical: 'https://example.com/canonical-b', noindex: false, nofollow: false, disallowed: false, hreflangOut: {} }],
    ]);
    const result = await inboundLowQualityRule.run(
      inboundContext(
        [
          { from: SRC_A, nofollow: false, anchor: 'A' },
          { from: SRC_B, nofollow: false, anchor: 'B' },
        ],
        pages
      )
    );
    expect(result.status).toBe('warn');
    expect(result.details?.canonicalizedSourceCount).toBe(2);
  });

  it('should pass when at least one followed link comes from a non-canonicalized page', async () => {
    const pages = new Map<string, SitePageInfo>([
      [SRC_A, { statusCode: 200, canonical: 'https://example.com/canonical-a', noindex: false, nofollow: false, disallowed: false, hreflangOut: {} }],
    ]);
    const result = await inboundLowQualityRule.run(
      inboundContext(
        [
          { from: SRC_A, nofollow: false, anchor: 'A' },
          { from: SRC_B, nofollow: false, anchor: 'B' },
        ],
        pages
      )
    );
    expect(result.status).toBe('pass');
  });

  it('should not treat an unrecorded source page as canonicalized away', async () => {
    // No pages map at all: the canonical check must not flip edges.
    const result = await inboundLowQualityRule.run(
      inboundContext([{ from: SRC_A, nofollow: false, anchor: 'A' }])
    );
    expect(result.status).toBe('pass');
    expect(result.details?.equityPassingCount).toBe(1);
  });
});

describe('inboundAnchorTextRule', () => {
  it('should report unmeasured without a crawl (no site graph)', async () => {
    const result = await inboundAnchorTextRule.run(createContext('<html></html>'));
    expect(result.weight).toBe(0);
  });

  it('should pass when nothing links to the page', async () => {
    const result = await inboundAnchorTextRule.run(inboundContext([]));
    expect(result.status).toBe('pass');
  });

  it('should warn when every followed inbound link uses a generic anchor', async () => {
    const result = await inboundAnchorTextRule.run(
      inboundContext([
        { from: SRC_A, nofollow: false, anchor: 'click here' },
        { from: SRC_B, nofollow: false, anchor: 'read more' },
      ])
    );
    expect(result.status).toBe('warn');
    expect(result.details?.genericAnchorCount).toBe(2);
  });

  it('should warn when followed inbound anchors are empty (image-only links)', async () => {
    const result = await inboundAnchorTextRule.run(
      inboundContext([{ from: SRC_A, nofollow: false, anchor: '' }])
    );
    expect(result.status).toBe('warn');
  });

  it('should pass when at least one followed inbound link uses a descriptive anchor', async () => {
    const result = await inboundAnchorTextRule.run(
      inboundContext([
        { from: SRC_A, nofollow: false, anchor: 'click here' },
        { from: SRC_B, nofollow: false, anchor: 'our pricing plans' },
      ])
    );
    expect(result.status).toBe('pass');
    expect(result.details?.genericAnchorCount).toBe(1);
  });

  it('should pass when there are no followed inbound links (links-inbound-all-nofollow covers that)', async () => {
    const result = await inboundAnchorTextRule.run(
      inboundContext([{ from: SRC_A, nofollow: true, anchor: 'click here' }])
    );
    expect(result.status).toBe('pass');
  });
});

describe('nofollowInternalRule', () => {
  it('passes a followed internal link', async () => {
    const result = await nofollowInternalRule.run(
      createTestContext('<html><body><a href="/pricing">Pricing</a></body></html>')
    );
    expect(result.status).toBe('pass');
  });

  it('warns when an internal link is nofollow', async () => {
    const result = await nofollowInternalRule.run(
      createTestContext('<html><body><a href="/pricing" rel="nofollow">Pricing</a></body></html>')
    );
    expect(result.status).toBe('warn');
  });

  it('ignores nofollow on an external link', async () => {
    const result = await nofollowInternalRule.run(
      createTestContext(
        '<html><body><a href="https://other.example/go" rel="nofollow">Out</a></body></html>'
      )
    );
    expect(result.status).toBe('pass');
  });
});

describe('localFileRule', () => {
  const run = (body: string) => localFileRule.run(createTestContext(`<html><body>${body}</body></html>`));

  it.each(['/home/', '/home/about', '/Users/profile', '/users/settings'])('passes the site route %s', async (href) => {
    expect((await run(`<a href="${href}">Page</a>`)).status).toBe('pass');
  });

  it.each([
    ['file:///C:/site/page.html', 'file: URL'],
    ['FILE:///home/me/page.html', 'file: URL'],
    ['C:\\site\\page.html', 'Windows drive path'],
    ['d:/site/page.html', 'Windows drive path'],
    ['\\\\fileserver\\share\\report.pdf', 'Windows network (UNC) path'],
  ])('fails %s', async (href, reason) => {
    const result = await run(`<a href="${href}">Doc</a>`);
    expect(result.status).toBe('fail');
    expect((result.details?.localFiles as Array<{ reason: string }>)[0].reason).toBe(reason);
  });

  it('reads src too', async () => {
    expect((await run('<img src="file:///tmp/x.png" alt="x">')).status).toBe('fail');
  });
});

describe('nofollowAppropriateRule', () => {
  const PAGE = 'https://example.com/';
  const external = (rel: string) => {
    const html = `<html><body><a href="https://ads.example.net/offer"${rel ? ` rel="${rel}"` : ''}>Sponsored offer</a></body></html>`;
    return nofollowAppropriateRule.run(
      createTestContext(html, {
        url: PAGE,
        links: [
          { href: 'https://ads.example.net/offer', text: 'Sponsored offer', isInternal: false, isNoFollow: rel.includes('nofollow') },
        ],
      })
    );
  };

  it('warns on a paid-looking external link with no qualifying rel', async () => {
    expect((await external('')).status).toBe('warn');
  });

  it.each(['sponsored', 'ugc', 'nofollow', 'noopener sponsored'])('accepts rel="%s" on a paid-looking link', async (rel) => {
    expect((await external(rel)).status).toBe('pass');
  });

  it('accepts an internal link marked ugc with nofollow, wherever it points', async () => {
    const html = '<html><body><a href="/go/answer-42" rel="ugc nofollow">Answer</a></body></html>';
    const result = await nofollowAppropriateRule.run(
      createTestContext(html, {
        url: PAGE,
        links: [{ href: 'https://example.com/go/answer-42', text: 'Answer', isInternal: true, isNoFollow: true }],
      })
    );
    expect(result.status).toBe('pass');
  });

  it('leaves nofollow on an internal link to links-nofollow-internal, which scores it', async () => {
    const html = '<html><body><a href="/pricing" rel="nofollow">Pricing</a></body></html>';
    const result = await nofollowAppropriateRule.run(
      createTestContext(html, {
        url: PAGE,
        links: [{ href: 'https://example.com/pricing', text: 'Pricing', isInternal: true, isNoFollow: true }],
      })
    );
    expect(result.status).toBe('pass');
  });
});

describe('localhostRule', () => {
  const PAGE = 'https://example.com/';
  const run = (href: string, inLinks = true) =>
    localhostRule.run(
      createTestContext(`<html><body><a href="${href}">Link</a></body></html>`, {
        url: PAGE,
        links: inLinks ? [{ href: new URL(href, PAGE).href, text: 'Link', isInternal: false, isNoFollow: false }] : [],
      })
    );

  it.each([
    'https://example.com/blog/localhost-tips',
    'https://example.com/go?next=http://127.0.0.1/',
    'https://mylocalhost.example/',
    '/docs/0.0.0.0-explained',
  ])('passes %s, whose host is not local', async (href) => {
    expect((await run(href)).status).toBe('pass');
  });

  it.each([
    'http://localhost/',
    'http://LOCALHOST:8080/page',
    'http://app.localhost/',
    'http://127.0.0.1/',
    'http://127.1.2.3/',
    'http://0.0.0.0/',
    'http://[::1]/',
    'https://staging.example.com:5173/',
    '//localhost/asset',
  ])('fails %s', async (href) => {
    expect((await run(href)).status).toBe('fail');
  });

  it('reads script and image sources by host too', async () => {
    const html =
      '<html><head><script src="http://localhost:3000/app.js"></script></head><body><img src="/img/localhost.png" alt="x"></body></html>';
    const result = await localhostRule.run(createTestContext(html, { url: PAGE }));
    expect(result.status).toBe('fail');
    expect(result.details?.localhostCount).toBe(1);
  });
});

describe('anchorTextRule', () => {
  const PAGE = 'https://example.com/';
  const run = (anchorHtml: string, text: string) =>
    anchorTextRule.run(
      createTestContext(`<html><body>${anchorHtml}</body></html>`, {
        url: PAGE,
        links: [{ href: 'https://example.com/pricing', text, isInternal: true, isNoFollow: false }],
      })
    );

  it('takes an image link’s alt as its text', async () => {
    const result = await run('<a href="/pricing"><img src="/p.png" alt="Pricing plans"></a>', '');
    expect(result.status).toBe('pass');
  });

  it('still flags an image link with no alt', async () => {
    const result = await run('<a href="/pricing"><img src="/p.png"></a>', '');
    expect(result).toMatchObject({ status: 'not-measured', details: { countedUnder: 'a11y-aria-labels', issueCount: 1 } });
  });

  it('still flags an image link whose alt says nothing', async () => {
    const result = await run('<a href="/pricing"><img src="/p.png" alt="click here"></a>', '');
    expect(result).toMatchObject({ status: 'not-measured', details: { countedUnder: 'a11y-link-text', issueCount: 1 } });
  });
});

describe('links-avoidable-redirect (advisory)', () => {
  const PAGE = 'https://example.com/';
  const internal = (href: string) => ({ href, text: 'x', isInternal: true, isNoFollow: false }) as LinkInfo;

  /** Stub fetch: a URL answers a redirect to its target, anything else 200 */
  function redirects(map: Record<string, string>, failing: string[] = []) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (failing.includes(url)) throw new TypeError('fetch failed');
        if (map[url]) return new Response(null, { status: 301, headers: { location: map[url] } });
        return new Response(null, { status: 200 });
      })
    );
  }

  afterEach(() => vi.unstubAllGlobals());

  it('names the kind of change for each form-only redirect', () => {
    expect(formOnlyChanges('https://example.com/a', 'https://example.com/a/')).toEqual(['trailing slash']);
    expect(formOnlyChanges('https://example.com/About', 'https://example.com/about')).toEqual(['letter case']);
    expect(formOnlyChanges('http://example.com/a', 'https://example.com/a')).toEqual(['http to https']);
    expect(formOnlyChanges('http://example.com/About', 'https://example.com/about/')).toEqual(['http to https', 'letter case', 'trailing slash']);
  });

  it('leaves real moves alone', () => {
    expect(formOnlyChanges('https://example.com/a', 'https://example.com/b')).toBeNull();
    expect(formOnlyChanges('https://example.com/a', 'https://www.example.com/a')).toBeNull();
    expect(formOnlyChanges('https://example.com/a?x=1', 'https://example.com/a')).toBeNull();
    expect(formOnlyChanges('https://example.com/a', 'http://example.com/a')).toBeNull();
  });

  it('warns on links that redirect only for form, naming the first, and ignores real moves', async () => {
    redirects({
      'https://example.com/pricing': 'https://example.com/pricing/',
      'https://example.com/old': 'https://example.com/new',
    });
    const links = [internal('https://example.com/pricing'), internal('https://example.com/old'), internal('https://example.com/ok')];
    const result = await avoidableRedirectRule.run(createTestContext('<html></html>', { url: PAGE, links }));
    expect(result.status).toBe('warn');
    expect(result.message).toContain('first, https://example.com/pricing goes to https://example.com/pricing/ (trailing slash)');
    expect(result.details?.flagged).toHaveLength(1);
    expect(result.details?.checked).toBe(3);
  });

  it('asks no request links-redirect-chains has not already asked in the same run', async () => {
    redirects({ 'https://example.com/pricing': 'https://example.com/pricing/' });
    const links = [internal('https://example.com/pricing'), internal('https://example.com/ok')];
    const context = createTestContext('<html></html>', { url: PAGE, links, urls: new UrlService({ siteUrl: PAGE }) });
    await redirectChainsRule.run(context);
    const asked = vi.mocked(fetch).mock.calls.length;
    await avoidableRedirectRule.run(context);
    expect(vi.mocked(fetch).mock.calls.length).toBe(asked);
  });

  it('passes when no sampled link redirects for form alone', async () => {
    redirects({ 'https://example.com/old': 'https://example.com/new' });
    const links = [internal('https://example.com/old'), internal('https://example.com/ok')];
    const result = await avoidableRedirectRule.run(createTestContext('<html></html>', { url: PAGE, links }));
    expect(result.status).toBe('pass');
  });

  it('is not measured without internal links, or when no link answered', async () => {
    const none = await avoidableRedirectRule.run(createTestContext('<html></html>', { url: PAGE }));
    expect(none.status).toBe('not-measured');
    expect(none.reason).toBe('not-applicable');

    redirects({}, ['https://example.com/down']);
    const silent = await avoidableRedirectRule.run(
      createTestContext('<html></html>', { url: PAGE, links: [internal('https://example.com/down')] })
    );
    expect(silent.status).toBe('not-measured');
    expect(silent.reason).toBe('could-not-verify');
    expect(avoidableRedirectRule.advisory).toBe(true);
  });
});

describe('links-avoidable-redirect in a crawl', () => {
  const ORIGIN = 'https://example.com';
  const filter = new UrlFilter();
  const internal = (href: string) => ({ href, text: 'x', isInternal: true, isNoFollow: false }) as LinkInfo;

  /** A crawl's records: what each exact URL answered first, keyed as the crawler keys them */
  function crawlSite(observed: Record<string, UrlObservation>): SiteContext {
    return {
      entryUrl: `${ORIGIN}/`,
      pageCount: 1,
      depthByUrl: new Map(),
      inboundLinksByUrl: new Map(),
      outboundLinksByUrl: new Map(),
      normalize: (url: string) => filter.normalizeUrl(url),
      formStatus: new Map(Object.entries(observed)),
    } as SiteContext;
  }

  afterEach(() => vi.unstubAllGlobals());

  it("reads every link the crawl already asked, past the sample, without a request", async () => {
    const fetchSpy = vi.fn(async () => {
      throw new Error('no request expected');
    });
    vi.stubGlobal('fetch', fetchSpy);
    const observed: Record<string, UrlObservation> = {};
    const links: LinkInfo[] = [];
    for (let i = 0; i < 25; i++) {
      observed[`${ORIGIN}/p${i}`] = { status: 200 };
      links.push(internal(`${ORIGIN}/p${i}`));
    }
    observed[`${ORIGIN}/late`] = { status: 301, location: `${ORIGIN}/late/` };
    observed[`${ORIGIN}/late/`] = { status: 200 };
    links.push(internal(`${ORIGIN}/late`));

    const result = await avoidableRedirectRule.run(
      createTestContext('<html></html>', { url: `${ORIGIN}/`, links, site: crawlSite(observed) })
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.status).toBe('warn');
    expect(result.details).toMatchObject({ checked: 26, readFromCrawl: 26, totalInternalLinks: 26 });
    expect(result.details?.flagged).toEqual([{ url: `${ORIGIN}/late`, finalUrl: `${ORIGIN}/late/`, changes: ['trailing slash'] }]);
  });

  it('names the links whose hop the redirect rules leave out of the page they reach', async () => {
    // /a answers 301 to /a/, and /s with its parameters in another order:
    // both are the crawler's choice of form, so redirect-type and
    // redirect-broken judge the pages as reached directly, and the linking
    // page is where the links are reported
    const observed: Record<string, UrlObservation> = {
      [`${ORIGIN}/a`]: { status: 301, location: `${ORIGIN}/a/` },
      [`${ORIGIN}/a/`]: { status: 200 },
      [`${ORIGIN}/s?b=2&a=1`]: { status: 302, location: `${ORIGIN}/s?a=1&b=2` },
      [`${ORIGIN}/s?a=1&b=2`]: { status: 200 },
    };
    const site = crawlSite(observed);
    const reached = [
      createTestContext('<html></html>', {
        url: `${ORIGIN}/a`,
        site,
        redirectChain: [
          { url: `${ORIGIN}/a`, statusCode: 301 },
          { url: `${ORIGIN}/a/`, statusCode: 200 },
        ],
      }),
      createTestContext('<html></html>', {
        url: `${ORIGIN}/s?b=2&a=1`,
        site,
        redirectChain: [
          { url: `${ORIGIN}/s?b=2&a=1`, statusCode: 302 },
          { url: `${ORIGIN}/s?a=1&b=2`, statusCode: 200 },
        ],
      }),
    ];
    for (const page of reached) {
      expect((await redirectTypeRule.run(page)).message).toBe("The page's own address does not redirect");
      expect((await brokenRedirectRule.run(page)).message).toBe('The page was reached without a redirect');
    }

    const linking = createTestContext('<html></html>', {
      url: `${ORIGIN}/`,
      site,
      links: [internal(`${ORIGIN}/a`), internal(`${ORIGIN}/s?b=2&a=1`)],
    });
    const result = await avoidableRedirectRule.run(linking);
    expect(result.status).toBe('warn');
    expect(result.details?.flagged).toEqual([
      { url: `${ORIGIN}/a`, finalUrl: `${ORIGIN}/a/`, changes: ['trailing slash'] },
      { url: `${ORIGIN}/s?b=2&a=1`, finalUrl: `${ORIGIN}/s?a=1&b=2`, changes: ['query parameters'] },
    ]);
  });

  it('treats another query as a real move outside a crawl', () => {
    expect(formOnlyChanges(`${ORIGIN}/s?b=2&a=1`, `${ORIGIN}/s?a=1&b=2`)).toBeNull();
    expect(formOnlyChanges(`${ORIGIN}/s?a=1`, `${ORIGIN}/s?a=2`, (url) => filter.normalizeUrl(url))).toBeNull();
  });

  it('leaves out a link to the URL that served the page', async () => {
    redirectsNowhere();
    const result = await avoidableRedirectRule.run(
      createTestContext('<html></html>', {
        url: `${ORIGIN}/start`,
        finalUrl: `${ORIGIN}/start/`,
        links: [internal(`${ORIGIN}/start/`), internal(`${ORIGIN}/other`)],
      })
    );
    expect(result.details).toMatchObject({ checked: 1, totalInternalLinks: 1 });
  });

  /** Every URL answers 200 */
  function redirectsNowhere() {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })));
  }
});

describe('links-malformed-href (advisory)', () => {
  const page = (body: string) => createTestContext(`<html><body>${body}</body></html>`, { url: 'https://example.com/blog/post' });

  it.each([
    ['www.example.com', 'no-scheme'],
    ['WWW.example.com/a', 'no-scheme'],
    ['http//example.com', 'missing-colon'],
    ['https//example.com', 'missing-colon'],
    ['https:/example.com', 'slashes'],
    ['https:example.com', 'slashes'],
    ['https:///example.com', 'slashes'],
    ['https:\\\\example.com', 'backslash'],
    ['/docs\\guide', 'backslash'],
    ['/docs\\guide?q=1', 'backslash'],
  ])('flags %s as %s', (href, problem) => {
    expect(hrefProblem(href)).toBe(problem);
  });

  // A backslash in the query or fragment is kept as typed: only the path reads it as a slash
  it.each(['https://example.com/a', '/a', 'a/b', '#top', '?q=1', 'mailto:a@example.com', 'tel:+1', 'javascript:void(0)', '', '/search?q=C:\\Users', '/a#x\\y', 'https://example.com/?path=a\\b#c\\d'])(
    'leaves %s alone',
    (href) => {
      expect(hrefProblem(href)).toBeNull();
    }
  );

  it('warns, naming the first link and where it really leads', async () => {
    const result = await malformedHrefRule.run(page('<a href="https://example.com/ok">ok</a><a href="www.partner.com">Partner</a><a href="https:/example.com/x">x</a>'));
    expect(result.status).toBe('warn');
    expect(result.message).toBe(
      '2 link addresses are mistyped; first, "www.partner.com" starts with www. but has no https:// and leads to https://example.com/blog/www.partner.com'
    );
    expect(result.details?.malformedCount).toBe(2);
  });

  it('says where a link leads from the served URL and the page\'s <base href>', async () => {
    const body = '<a href="www.partner.com">Partner</a>';
    const redirected = createTestContext(`<html><body>${body}</body></html>`, {
      url: 'http://example.com/old',
      finalUrl: 'https://example.com/blog/post',
    });
    expect((await malformedHrefRule.run(redirected)).details?.malformed).toMatchObject([
      { resolvesTo: 'https://example.com/blog/www.partner.com' },
    ]);
    const withBase = createTestContext(`<html><body>${body}</body></html>`, {
      url: 'https://example.com/blog/post',
      baseUrl: 'https://example.com/en/',
    });
    expect((await malformedHrefRule.run(withBase)).details?.malformed).toMatchObject([{ resolvesTo: 'https://example.com/en/www.partner.com' }]);
  });

  it('passes well-formed links', async () => {
    const result = await malformedHrefRule.run(page('<a href="/a">a</a><a href="https://other.com/">b</a>'));
    expect(result.status).toBe('pass');
    expect(result.details?.checked).toBe(2);
  });

  it('is not measured on a page without links', async () => {
    const result = await malformedHrefRule.run(page('<p>none</p>'));
    expect(result.status).toBe('not-measured');
    expect(result.reason).toBe('not-applicable');
    expect(malformedHrefRule.advisory).toBe(true);
  });
});

describe('links-external-redirect (advisory)', () => {
  const PAGE = 'https://example.com/';
  const external = (href: string) => ({ href, text: 'x', isInternal: false, isNoFollow: false }) as LinkInfo;
  const answer = (url: string, finalUrl = url, extra: Partial<UrlInfo> = {}): UrlInfo => ({
    url,
    status: 200,
    headers: {},
    contentType: null,
    contentLength: null,
    finalUrl,
    verdict: 'ok',
    ...extra,
  });
  const checked = (...infos: UrlInfo[]): ExternalLinkCheck => ({
    enabled: true,
    results: new Map(infos.map((info) => [info.url, info])),
    notChecked: new Set(),
    linkedFrom: new Map(),
  });
  const run = (links: LinkInfo[], check: ExternalLinkCheck) =>
    externalRedirectRule.run(createTestContext('<html></html>', { url: PAGE, links, externalLinks: check }));

  it('lists redirecting links with their final URLs and names the first', async () => {
    const result = await run(
      [external('https://old.test/a'), external('https://same.test/'), external('https://moved.test/b'), external('https://gone.test/c')],
      checked(
        answer('https://old.test/a', 'https://new.test/a'),
        answer('https://same.test/'),
        answer('https://moved.test/b', 'https://moved.test/c/'),
        answer('https://gone.test/c', 'https://gone.test/d', { status: 404, verdict: 'broken' })
      )
    );
    expect(result.status).toBe('warn');
    expect(result.message).toBe('2 external links redirect; first, https://old.test/a goes to https://new.test/a');
    expect(result.details?.redirects).toEqual([
      { url: 'https://old.test/a', finalUrl: 'https://new.test/a', status: 200 },
      { url: 'https://moved.test/b', finalUrl: 'https://moved.test/c/', status: 200 },
    ]);
    expect(result.details?.gonePageRedirects).toEqual([{ url: 'https://gone.test/c', finalUrl: 'https://gone.test/d', status: 404 }]);
  });

  it('judges an answer from the link cache like a live one', async () => {
    const links = [external('https://old.test/a'), external('https://live.test/')];
    const judge = (cached: boolean) =>
      run(links, checked(answer('https://old.test/a', 'https://new.test/a', cached ? { cached } : {}), answer('https://live.test/', undefined, cached ? { cached } : {})));
    const live = await judge(false);
    expect(live.status).toBe('warn');
    expect(await judge(true)).toEqual(live);
  });

  it('does not pass a page with a link that gave no answer or was not asked', async () => {
    const result = await run(
      [external('https://live.test/'), external('https://down.test/'), external('https://past-the-budget.test/')],
      checked(answer('https://live.test/'), answer('https://down.test/', undefined, { status: 0, verdict: 'unknown' }))
    );
    expect(result).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', details: { totalExternal: 3, checked: 1, noAnswer: 2 } });
    expect(result.message).toBe('1 external link checked does not redirect, but 2 of 3 gave no answer or were not asked');
  });

  it('never repeats a credential from a link', async () => {
    const result = await run(
      [external('https://user:secret@old.test/a')],
      checked(answer('https://user:secret@old.test/a', 'https://user:secret@new.test/a'))
    );
    expect(result.status).toBe('warn');
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(result.message).toContain('https://old.test/a goes to https://new.test/a');
  });

  it('does not read a credential dropped on the way as a redirect', async () => {
    const result = await run(
      [external('https://user:secret@old.test/a')],
      checked(answer('https://user:secret@old.test/a', 'https://old.test/a'))
    );
    expect(result.status).toBe('pass');
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('is not measured when checking is off, with no external links, or when none answered', async () => {
    expect(await run([external('https://a.test/')], EXTERNAL_LINKS_DISABLED)).toMatchObject({ status: 'not-measured', reason: 'disabled' });
    expect(await run([], checked())).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    const silent = await run([external('https://down.test/')], checked(answer('https://down.test/', 'https://down.test/', { status: 0, verdict: 'unknown' })));
    expect(silent).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    expect(externalRedirectRule.advisory).toBe(true);
  });

  it('reads the final URL of a live check on a single page', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const response = new Response(null, { status: 200 });
        const url = String(input);
        Object.defineProperty(response, 'url', { value: url === 'https://old.test/a' ? 'https://new.test/a' : url });
        return response;
      })
    );
    try {
      const result = await externalRedirectRule.run(
        createTestContext('<html></html>', { url: PAGE, links: [external('https://old.test/a')], urls: new UrlService({ siteUrl: PAGE }) })
      );
      expect(result.status).toBe('warn');
      expect(result.details?.redirects).toEqual([{ url: 'https://old.test/a', finalUrl: 'https://new.test/a', status: 200 }]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('links-onclick', () => {
  const page = (body: string) => createTestContext(`<html><body>${body}</body></html>`, { url: 'https://example.com/shop/' });

  it('passes an anchor whose href a crawler can follow, whatever its onclick does', async () => {
    const result = await onclickRule.run(
      page(`<a href="/products/category/shoes" onclick="window.location='/products/category/shoes?ref=nav'">Shoes</a>`)
    );
    expect(result.status).toBe('pass');
    const relative = await onclickRule.run(page(`<a href="boots" onclick="location.href='boots'">Boots</a>`));
    expect(relative.status).toBe('pass');
  });

  it('fails an anchor whose only way to the target is the onclick', async () => {
    for (const href of ['', ' href=""', ' href="#"', ' href="javascript:void(0)"']) {
      const result = await onclickRule.run(page(`<a${href} onclick="window.location='/shoes'">Shoes</a>`));
      expect(result.status, href || 'no href').toBe('fail');
    }
  });

  it('still fails a span, div or button that navigates by onclick', async () => {
    const result = await onclickRule.run(page(`<div onclick="location.assign('/shoes')">Shoes</div>`));
    expect(result.status).toBe('fail');
  });
});
