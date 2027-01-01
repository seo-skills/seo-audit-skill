import { describe, it, expect, vi } from 'vitest';
import { sitemapNon200Rule } from './sitemap-non-200.js';
import { sitemapNonCanonicalRule } from './sitemap-non-canonical.js';
import { sitemapDisallowedRule } from './sitemap-disallowed.js';
import { sitemapCrossDuplicatesRule } from './sitemap-cross-duplicates.js';
import { sitemapHreflangRule } from './sitemap-hreflang.js';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditContext, SiteContext, SitemapCheckSummary, SitemapEntry, SitePageInfo } from '../../types.js';

/**
 * URL normalisation matching the crawler's contract: lowercase host, strip a
 * trailing slash from non-root paths, keep the query string.
 */
function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    let path = u.pathname;
    if (path.length > 1 && path.endsWith('/')) {
      path = path.slice(0, -1);
    }
    return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`;
  } catch {
    return url.toLowerCase().replace(/\/$/, '');
  }
}

/**
 * Build a SiteContext whose `pages` map covers the given URLs.
 *
 * @param pages - URL → partial SitePageInfo; missing fields get crawl-success
 *   defaults (200, indexable, allowed, no hreflang)
 */
function makeSite(pages: Record<string, Partial<SitePageInfo>>): SiteContext {
  const pageMap = new Map<string, SitePageInfo>();
  for (const [url, info] of Object.entries(pages)) {
    pageMap.set(normalizeUrl(url), {
      statusCode: 200,
      noindex: false,
      nofollow: false,
      disallowed: false,
      hreflangOut: {},
      ...info,
    });
  }
  return {
    entryUrl: normalizeUrl('https://example.com/'),
    pageCount: pageMap.size,
    depthByUrl: new Map(),
    inboundLinksByUrl: new Map(),
    outboundLinksByUrl: new Map(),
    normalize: normalizeUrl,
    pages: pageMap,
  };
}

const OK = 'https://example.com/ok';
const GONE = 'https://example.com/gone';
const BOOM = 'https://example.com/boom';
const MOVED = 'https://example.com/moved';
const SLOW = 'https://example.com/slow';
const HIDDEN = 'https://example.com/hidden';

function ctx(overrides: Partial<AuditContext>): AuditContext {
  return createTestContext('<html><body></body></html>', overrides);
}

describe('sitemapNon200Rule', () => {
  const sitemapUrls = [OK, GONE, BOOM, MOVED, SLOW];

  it('reports unmeasured without a crawl (no site graph)', async () => {
    const result = await sitemapNon200Rule.run(ctx({ sitemapUrls }));
    expect(result.weight).toBe(0);
  });

  it('reports unmeasured when the crawl recorded no per-page data', async () => {
    const site = makeSite({});
    delete site.pages;
    const result = await sitemapNon200Rule.run(ctx({ site, sitemapUrls }));
    expect(result.weight).toBe(0);
  });

  it('reports unmeasured when there are no sitemap URLs', async () => {
    const site = makeSite({ [OK]: {} });
    const result = await sitemapNon200Rule.run(ctx({ site }));
    expect(result.weight).toBe(0);
  });

  it('fails on 4xx and 5xx sitemap URLs', async () => {
    const site = makeSite({
      [OK]: {},
      [GONE]: { statusCode: 404 },
      [BOOM]: { statusCode: 500 },
    });
    const result = await sitemapNon200Rule.run(ctx({ site, sitemapUrls: [OK, GONE, BOOM] }));
    expect(result.status).toBe('fail');
    expect(result.details?.clientErrorCount).toBe(1);
    expect(result.details?.serverErrorCount).toBe(1);
  });

  it('does not call a URL that refused the crawl broken, and counts it beside the others', async () => {
    const refused = makeSite({ [HIDDEN]: { statusCode: 403 } });
    expect(await sitemapNon200Rule.run(ctx({ site: refused, sitemapUrls: [HIDDEN] }))).toMatchObject({
      status: 'not-measured',
      reason: 'could-not-verify',
      message: '1 sitemap URL refused the crawl (HTTP 403) and could not be verified',
    });

    // A block page may come with another status; what the crawl saw in it decides
    const blocked = makeSite({ [OK]: {}, [HIDDEN]: { statusCode: 400, botProtected: true } });
    const part = await sitemapNon200Rule.run(ctx({ site: blocked, sitemapUrls: [OK, HIDDEN] }));
    expect(part).toMatchObject({ status: 'not-measured', details: { refusedCount: 1, forbiddenCount: 0, clientErrorCount: 0 } });
    expect(part.message).toContain('the other 1 read returns a success status');

    const mixed = makeSite({ [HIDDEN]: { statusCode: 403 }, [GONE]: { statusCode: 404 } });
    const failed = await sitemapNon200Rule.run(ctx({ site: mixed, sitemapUrls: [HIDDEN, GONE, SLOW] }));
    expect(failed).toMatchObject({ status: 'fail', details: { clientErrorCount: 1, refusedCount: 1, forbiddenCount: 1 } });
    expect(failed.message).toBe(
      '1 sitemap URL returns an error status (1 4xx); 1 sitemap URL refused the crawl (HTTP 403) and could not be verified; 1 more listed URL was neither crawled nor checked'
    );
  });

  it('warns on redirected and timed-out sitemap URLs', async () => {
    const site = makeSite({
      [OK]: {},
      [MOVED]: { statusCode: 301 },
      [SLOW]: { statusCode: 0 },
    });
    const result = await sitemapNon200Rule.run(ctx({ site, sitemapUrls: [OK, MOVED, SLOW] }));
    expect(result.status).toBe('warn');
    expect(result.details?.redirectCount).toBe(1);
    expect(result.details?.timedOutCount).toBe(1);
  });

  it('passes when every crawled sitemap URL returns 2xx', async () => {
    const site = makeSite({ [OK]: {}, [MOVED]: { statusCode: 200 } });
    const result = await sitemapNon200Rule.run(ctx({ site, sitemapUrls: [OK, MOVED] }));
    expect(result.status).toBe('pass');
  });

  it('ignores sitemap URLs the crawl never reached', async () => {
    const site = makeSite({ [OK]: {} });
    const result = await sitemapNon200Rule.run(
      ctx({ site, sitemapUrls: [OK, 'https://example.com/never-crawled'] })
    );
    expect(result.status).toBe('pass');
    expect(result.details?.notCrawledCount).toBe(1);
    expect(result.details?.checkedCount).toBe(1);
  });
});

describe('sitemapNon200Rule: what a link check learned', () => {
  const NEVER = 'https://example.com/never-crawled';
  const verdict = async (first: { status: number; rateLimited?: boolean } | undefined) => {
    const known = vi.fn(async () => ({ first }));
    const urls = { known, get: () => { throw new Error('asked'); } } as unknown as AuditContext['urls'];
    return sitemapNon200Rule.run(ctx({ site: makeSite({ [OK]: {} }), sitemapUrls: [OK, NEVER], urls }));
  };

  it('counts the 404 a link check got', async () => {
    expect(await verdict({ status: 404 })).toMatchObject({ status: 'fail', details: { clientErrorCount: 1, notCrawledCount: 0 } });
  });

  it('leaves out what no check asked, or nobody answered', async () => {
    for (const first of [undefined, { status: 0 }, { status: 429, rateLimited: true }]) {
      expect(await verdict(first)).toMatchObject({ status: 'pass', details: { notCrawledCount: 1 } });
    }
  });
});

describe('sitemapNon200Rule: what the run learned about each exact URL', () => {
  const checks = (over: Partial<SitemapCheckSummary> = {}): SitemapCheckSummary => ({
    enabled: true,
    eligible: 1,
    cap: 10,
    checked: 1,
    notChecked: 0,
    perSitemap: [],
    unread: [],
    ...over,
  });

  it('reads a listed form that redirects as a redirect, even when the page it reaches was crawled', async () => {
    const site = makeSite({ [OK]: {} });
    site.formStatus = new Map([[`${OK}/`, { status: 301, location: OK }]]);
    const result = await sitemapNon200Rule.run(ctx({ site, sitemapUrls: [`${OK}/`] }));
    expect(result.status).toBe('warn');
    expect(result.details?.redirects).toEqual([{ url: `${OK}/`, statusCode: 301 }]);
  });

  it('fails on a 404 only a status check saw', async () => {
    const site = makeSite({ [OK]: {} });
    site.sitemapStatusByUrl = new Map([[GONE, { status: 404 }]]);
    site.sitemapChecks = checks();
    const result = await sitemapNon200Rule.run(ctx({ site, sitemapUrls: [OK, GONE] }));
    expect(result.status).toBe('fail');
    expect(result.details?.sitemapChecks).toMatchObject({ judgedByCheckOnly: 1 });
  });

  it('never calls a check that got no answer broken, nor counts it as read', async () => {
    const site = makeSite({ [OK]: {} });
    site.sitemapStatusByUrl = new Map([
      [SLOW, { status: 0, failure: 'timeout' }],
      [BOOM, { status: 429, rateLimited: true }],
    ]);
    site.sitemapChecks = checks({ eligible: 2, checked: 2 });
    const result = await sitemapNon200Rule.run(ctx({ site, sitemapUrls: [OK, SLOW, BOOM] }));
    expect(result.status).toBe('pass');
    expect(result.details).toMatchObject({ checkedCount: 1, notVerifiedCount: 2, timedOutCount: 0 });
  });

  it('could not verify when nothing was read, or when the time limit cut the checks short', async () => {
    const none = makeSite({});
    none.sitemapStatusByUrl = new Map([[SLOW, { status: 0, failure: 'timeout' }]]);
    none.sitemapChecks = checks();
    expect(await sitemapNon200Rule.run(ctx({ site: none, sitemapUrls: [SLOW] }))).toMatchObject({
      status: 'not-measured',
      reason: 'could-not-verify',
    });

    const cut = makeSite({ [OK]: {}, [MOVED]: { statusCode: 200 } });
    cut.sitemapChecks = checks({ eligible: 3, checked: 0, notChecked: 3 });
    expect(await sitemapNon200Rule.run(ctx({ site: cut, sitemapUrls: [OK, MOVED, GONE] }))).toMatchObject({
      status: 'not-measured',
      reason: 'could-not-verify',
    });

    // A confirmed error still fails, cut short or not
    cut.sitemapStatusByUrl = new Map([[GONE, { status: 410 }]]);
    expect((await sitemapNon200Rule.run(ctx({ site: cut, sitemapUrls: [OK, MOVED, GONE, BOOM] }))).status).toBe('fail');
  });

  it('has nothing to read when no listed URL is one the crawl would request', async () => {
    const site = makeSite({ [OK]: {} });
    site.sitemapChecks = checks({ eligible: 0, checked: 0 });
    expect(await sitemapNon200Rule.run(ctx({ site, sitemapUrls: ['http://www.example.com/elsewhere'] }))).toMatchObject({
      status: 'not-measured',
      reason: 'not-applicable',
    });

    // A check that got no answer still could not verify
    site.sitemapStatusByUrl = new Map([[SLOW, { status: 0, failure: 'timeout' }]]);
    site.sitemapChecks = checks({ eligible: 1, checked: 1 });
    expect(await sitemapNon200Rule.run(ctx({ site, sitemapUrls: [SLOW] }))).toMatchObject({ reason: 'could-not-verify' });
  });

  it('reads an http:// listing of an https site at its https address, and says so', async () => {
    const site = makeSite({ [OK]: {}, [GONE]: { statusCode: 404 } });
    const http = (url: string) => url.replace('https:', 'http:');
    const checked = 'https://example.com/checked';
    site.sitemapStatusByUrl = new Map([[checked, { status: 500 }]]);
    const failed = await sitemapNon200Rule.run(ctx({ site, sitemapUrls: [OK, GONE, checked].map(http) }));
    expect(failed).toMatchObject({ status: 'fail', details: { checkedCount: 3, clientErrorCount: 1, serverErrorCount: 1, readUnderCrawlScheme: 3 } });
    expect(failed.message).toContain('3 listed http:// addresses were read at their https:// address');
    const passed = await sitemapNon200Rule.run(ctx({ site, sitemapUrls: [http(OK)] }));
    expect(passed).toMatchObject({ status: 'pass', message: expect.stringContaining('1 listed http:// address was read at its https:// address') });
    expect((await sitemapNon200Rule.run(ctx({ site, sitemapUrls: [OK] }))).details).not.toHaveProperty('readUnderCrawlScheme');

    // The answer of the http:// address itself comes first, when the crawl asked it
    site.formStatus = new Map([[http(OK), { status: 301 }]]);
    expect((await sitemapNon200Rule.run(ctx({ site, sitemapUrls: [http(OK)] }))).status).toBe('warn');
  });

  it('says not requested when nothing listed was crawled and the checks were turned off', async () => {
    const site = makeSite({ [OK]: {} });
    site.sitemapChecks = { enabled: false, eligible: 0, cap: 0, checked: 0, notChecked: 0, perSitemap: [], unread: [] };
    expect(await sitemapNon200Rule.run(ctx({ site, sitemapUrls: [GONE] }))).toMatchObject({
      status: 'not-measured',
      reason: 'not-requested',
    });
  });
});

describe('sitemapNonCanonicalRule', () => {
  const ALIAS = 'https://example.com/alias';
  const TARGET = 'https://example.com/target';

  it('reports unmeasured without a crawl', async () => {
    const result = await sitemapNonCanonicalRule.run(ctx({ sitemapUrls: [OK] }));
    expect(result.weight).toBe(0);
  });

  it('reports unmeasured when there are no sitemap URLs', async () => {
    const site = makeSite({ [OK]: {} });
    const result = await sitemapNonCanonicalRule.run(ctx({ site }));
    expect(result.weight).toBe(0);
  });

  it('fails when a sitemap URL canonicalises to a different URL', async () => {
    const site = makeSite({
      [ALIAS]: { canonical: TARGET },
      [TARGET]: { canonical: TARGET },
    });
    const result = await sitemapNonCanonicalRule.run(
      ctx({ site, sitemapUrls: [ALIAS, TARGET] })
    );
    expect(result.status).toBe('fail');
    expect(result.details?.canonicalisedCount).toBe(1);
    expect(result.details?.canonicalisedUrls).toEqual([{ url: ALIAS, canonical: TARGET }]);
  });

  it('holds a canonical in the header of a checked http:// listing against the address it was asked at', async () => {
    const site = makeSite({ [OK]: {} });
    const asked = 'https://example.com/checked';
    const run = (link: string) => {
      site.sitemapStatusByUrl = new Map([[asked, { status: 200, link }]]);
      return sitemapNonCanonicalRule.run(ctx({ site, sitemapUrls: [asked.replace('https:', 'http:')] }));
    };
    expect(await run(`<${asked}>; rel="canonical"`)).toMatchObject({ status: 'pass' });
    expect(await run(`<${OK}>; rel="canonical"`)).toMatchObject({ status: 'fail' });
  });

  it('passes on self-referential canonicals, ignoring cosmetic differences', async () => {
    const site = makeSite({ [OK]: { canonical: `${OK}/` } });
    const result = await sitemapNonCanonicalRule.run(ctx({ site, sitemapUrls: [OK] }));
    expect(result.status).toBe('pass');
  });

  it('passes when sitemap URLs declare no canonical', async () => {
    const site = makeSite({ [OK]: {} });
    const result = await sitemapNonCanonicalRule.run(ctx({ site, sitemapUrls: [OK] }));
    expect(result.status).toBe('pass');
  });

  it('skips unresolvable (null) canonicals and uncrawled URLs', async () => {
    const site = makeSite({ [OK]: { canonical: null } });
    const result = await sitemapNonCanonicalRule.run(
      ctx({ site, sitemapUrls: [OK, 'https://example.com/never-crawled'] })
    );
    expect(result.status).toBe('pass');
    expect(result.details?.notCrawledCount).toBe(1);
  });
});

describe('sitemapDisallowedRule', () => {
  it('reports unmeasured without a crawl', async () => {
    const result = await sitemapDisallowedRule.run(ctx({ sitemapUrls: [OK] }));
    expect(result.weight).toBe(0);
  });

  it('reports unmeasured when there are no sitemap URLs', async () => {
    const site = makeSite({ [OK]: {} });
    const result = await sitemapDisallowedRule.run(ctx({ site }));
    expect(result.weight).toBe(0);
  });

  it('fails when a sitemap URL is disallowed by robots.txt', async () => {
    const site = makeSite({ [OK]: {}, [HIDDEN]: { disallowed: true } });
    const result = await sitemapDisallowedRule.run(
      ctx({ site, sitemapUrls: [OK, HIDDEN], robotsTxtContent: 'User-agent: *\nDisallow: /hidden' })
    );
    expect(result.status).toBe('fail');
    expect(result.details?.disallowedUrls).toEqual([HIDDEN]);
  });

  it('reports unmeasured when nothing is disallowed and robots.txt was never fetched', async () => {
    const site = makeSite({ [OK]: {} });
    const result = await sitemapDisallowedRule.run(ctx({ site, sitemapUrls: [OK] }));
    expect(result.weight).toBe(0);
  });

  it('passes when robots.txt was fetched and nothing in the sitemap is disallowed', async () => {
    const site = makeSite({ [OK]: {} });
    const result = await sitemapDisallowedRule.run(
      ctx({ site, sitemapUrls: [OK], robotsTxtContent: 'User-agent: *\nAllow: /' })
    );
    expect(result.status).toBe('pass');
  });

  it('passes when robots.txt was evaluated (other pages disallowed) but no sitemap URL is', async () => {
    const site = makeSite({ [OK]: {}, [HIDDEN]: { disallowed: true } });
    const result = await sitemapDisallowedRule.run(ctx({ site, sitemapUrls: [OK] }));
    expect(result.status).toBe('pass');
  });
});

describe('sitemapCrossDuplicatesRule', () => {
  const SITEMAP_A = 'https://example.com/sitemap-posts.xml';
  const SITEMAP_B = 'https://example.com/sitemap-pages.xml';
  const site = makeSite({ [OK]: {}, [GONE]: {} });

  it('reports unmeasured without a crawl', async () => {
    const result = await sitemapCrossDuplicatesRule.run(ctx({ sitemapUrls: [OK] }));
    expect(result.weight).toBe(0);
  });

  it('reports unmeasured when there are no sitemap URLs', async () => {
    const result = await sitemapCrossDuplicatesRule.run(ctx({ site }));
    expect(result.weight).toBe(0);
  });

  it('reports unmeasured when sitemap document membership was not recorded', async () => {
    const result = await sitemapCrossDuplicatesRule.run(ctx({ site, sitemapUrls: [OK] }));
    expect(result.weight).toBe(0);
  });

  it('warns when a URL is declared by more than one sitemap document', async () => {
    const sitemapUrlSources = new Map<string, string[]>([
      [OK, [SITEMAP_A, SITEMAP_B]],
      [GONE, [SITEMAP_B]],
    ]);
    const result = await sitemapCrossDuplicatesRule.run(
      ctx({ site, sitemapUrls: [OK, GONE], sitemapUrlSources })
    );
    expect(result.status).toBe('warn');
    expect(result.weight).not.toBe(0);
    expect(result.details?.duplicateCount).toBe(1);
    expect(result.details?.duplicateUrls).toEqual([{ url: OK, sitemaps: [SITEMAP_A, SITEMAP_B] }]);
  });

  it('passes when every URL belongs to exactly one sitemap', async () => {
    const sitemapUrlSources = new Map<string, string[]>([
      [OK, [SITEMAP_A]],
      [GONE, [SITEMAP_B]],
    ]);
    const result = await sitemapCrossDuplicatesRule.run(
      ctx({ site, sitemapUrls: [OK, GONE], sitemapUrlSources })
    );
    expect(result.status).toBe('pass');
  });
});

describe('sitemapHreflangRule (advisory)', () => {
  const EN = 'https://example.com/en/';
  const DE = 'https://example.com/de/';
  const FR = 'https://example.com/fr/';
  const alt = (hreflang: string, href: string) => ({ hreflang, href });
  /** A cluster where each entry lists all three, itself included */
  const cluster = (): SitemapEntry[] =>
    [EN, DE, FR].map((loc) => ({ loc, alternates: [alt('en', EN), alt('de', DE), alt('fr', FR)] }));

  it('passes a cluster whose entries all list each other', async () => {
    const result = await sitemapHreflangRule.run(ctx({ url: EN, sitemapEntries: cluster(), sitemapComplete: true }));
    expect(result.status).toBe('pass');
    expect(result.details?.alternates).toBe(3);
  });

  it('warns on a missing return link, naming it', async () => {
    const entries = cluster();
    entries[1].alternates = [alt('de', DE), alt('fr', FR)];
    const result = await sitemapHreflangRule.run(ctx({ url: EN, sitemapEntries: entries, sitemapComplete: true }));
    expect(result.status).toBe('warn');
    expect(result.message).toContain(`the de alternate ${DE} does not list this page back`);
  });

  it('warns on a target with no entry of its own, a bad code and a relative href', async () => {
    const entries: SitemapEntry[] = [
      { loc: EN, alternates: [alt('en', EN), alt('en-UK', 'https://example.com/uk/'), alt('english', '/fr/')] },
    ];
    const result = await sitemapHreflangRule.run(ctx({ url: EN, sitemapEntries: entries, sitemapComplete: true }));
    expect(result.status).toBe('warn');
    const problems = (result.details?.problems as Array<{ problem: string }>).map((p) => p.problem);
    expect(problems).toEqual(['region-not-a-country', 'not-in-sitemap', 'invalid-code', 'not-absolute']);
  });

  it('does not count a target missing from a sitemap read only in part', async () => {
    const entries: SitemapEntry[] = [{ loc: EN, alternates: [alt('en', EN), alt('de', DE)] }];
    const result = await sitemapHreflangRule.run(ctx({ url: EN, sitemapEntries: entries, sitemapComplete: false }));
    expect(result.status).toBe('pass');
    expect(result.details?.notCheckedSitemapPartial).toBe(1);
  });

  it('matches the page with the crawl\'s own URL key', async () => {
    const site = makeSite({ [EN]: {} });
    const result = await sitemapHreflangRule.run(
      ctx({ url: 'https://example.com/en', site, sitemapEntries: cluster(), sitemapComplete: true })
    );
    expect(result.status).toBe('pass');
  });

  it('is not measured without a sitemap, or for a page with no alternates there', async () => {
    const unread = await sitemapHreflangRule.run(ctx({ url: EN }));
    expect(unread.status).toBe('not-measured');
    expect(unread.reason).toBe('could-not-verify');

    const unlisted = await sitemapHreflangRule.run(ctx({ url: EN, sitemapEntries: [{ loc: DE }] }));
    expect(unlisted.reason).toBe('not-applicable');

    const plain = await sitemapHreflangRule.run(ctx({ url: EN, sitemapEntries: [{ loc: EN }] }));
    expect(plain.reason).toBe('not-applicable');
  });

  it("reads the entry of the URL that served the page", async () => {
    const result = await sitemapHreflangRule.run(
      ctx({ url: 'https://example.com/english', finalUrl: EN, sitemapEntries: cluster(), sitemapComplete: true })
    );
    expect(result.status).toBe('pass');
  });

  it("does not ask this site's sitemap for another site's alternate", async () => {
    const entries: SitemapEntry[] = [{ loc: EN, alternates: [alt('en', EN), alt('fr', 'https://example.fr/')] }];
    const result = await sitemapHreflangRule.run(ctx({ url: EN, sitemapEntries: entries, sitemapComplete: true }));
    expect(result.status).toBe('pass');
    expect(result.details?.otherOriginNotListed).toBe(1);
  });

  it('reports an alternate robots.txt disallows, as Googlebot reads it', async () => {
    const robotsTxt = {
      url: 'https://example.com/robots.txt',
      origin: 'https://example.com',
      outcome: 'ok' as const,
      status: 200,
      content: 'User-agent: Googlebot\nDisallow: /de/\n',
    };
    const result = await sitemapHreflangRule.run(ctx({ url: EN, robotsTxt, sitemapEntries: cluster(), sitemapComplete: true }));
    expect(result.status).toBe('warn');
    expect(result.message).toContain(`the de alternate ${DE} is disallowed by robots.txt`);

    const staging = await sitemapHreflangRule.run(ctx({ url: EN, robotsTxt, staging: true, sitemapEntries: cluster(), sitemapComplete: true }));
    expect(staging.status).toBe('pass');
  });

  it('is advisory', () => {
    expect(sitemapHreflangRule.advisory).toBe(true);
  });
});
