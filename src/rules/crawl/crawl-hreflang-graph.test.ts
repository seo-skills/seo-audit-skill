import { describe, it, expect } from 'vitest';
import { hreflangIncomingConflictRule } from './hreflang-incoming-conflict.js';
import { hreflangReciprocityRule } from './hreflang-reciprocity.js';
import { hreflangTargetCanonicalizedRule } from './hreflang-target-canonicalized.js';
import { hreflangToNoindexRule } from './hreflang-to-noindex.js';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditContext, SiteContext, SitePageInfo } from '../../types.js';
import type { RobotsSnapshot } from '../../crawler/robots.js';

/**
 * Build a SiteContext with per-page crawl records.
 *
 * @param entry - Crawl entry URL
 * @param pages - URL → partial crawl record (defaults: 200, indexable, allowed)
 */
function makeSite(
  entry: string,
  pages: Record<string, Partial<SitePageInfo>>
): SiteContext {
  const pagesMap = new Map<string, SitePageInfo>();
  for (const [url, p] of Object.entries(pages)) {
    pagesMap.set(url, {
      statusCode: 200,
      noindex: false,
      nofollow: false,
      disallowed: false,
      hreflangOut: {},
      ...p,
    });
  }
  return {
    entryUrl: entry,
    pageCount: pagesMap.size,
    depthByUrl: new Map(),
    inboundLinksByUrl: new Map(),
    outboundLinksByUrl: new Map(),
    // Identity normalisation keeps the fixtures readable.
    normalize: (u: string) => u,
    pages: pagesMap,
  };
}

const HOME = 'https://example.com/';
const PAGE_A = 'https://example.com/a';
const PAGE_B = 'https://example.com/b';
const PAGE_C = 'https://example.com/c';

function pageIn(url: string, site: SiteContext, html = '<html><body></body></html>'): AuditContext {
  return createTestContext(html, { url, site });
}

describe('hreflangIncomingConflictRule', () => {
  it('reports unmeasured without crawl state', async () => {
    const result = await hreflangIncomingConflictRule.run(
      createTestContext('<html></html>', { url: PAGE_A })
    );
    expect(result.weight).toBe(0);
  });

  it('fails when other pages annotate this URL with different codes', async () => {
    const site = makeSite(HOME, {
      [PAGE_A]: {},
      [PAGE_B]: { hreflangOut: { en: PAGE_A } },
      [PAGE_C]: { hreflangOut: { fr: PAGE_A } },
    });
    const result = await hreflangIncomingConflictRule.run(pageIn(PAGE_A, site));
    expect(result.status).toBe('fail');
    const conflicts = result.details?.conflicts as Array<{ hreflang: string; sources: string[] }>;
    expect(conflicts).toHaveLength(2);
    expect(conflicts.map((c) => c.hreflang).sort()).toEqual(['en', 'fr']);
  });

  it('lets one URL stand for several regions of a language, as i18n-hreflang-conflicting does', async () => {
    const site = makeSite(HOME, {
      [PAGE_A]: {},
      [PAGE_B]: { hreflangOut: { de: PAGE_A, 'de-AT': PAGE_A } },
      [PAGE_C]: { hreflangOut: { 'de-CH': PAGE_A } },
    });
    const result = await hreflangIncomingConflictRule.run(pageIn(PAGE_A, site));
    expect(result).toMatchObject({ status: 'pass', details: { incomingCodes: ['de', 'de-at', 'de-ch'], sources: [PAGE_B, PAGE_C] } });
  });

  it('passes when other pages agree on the code for this URL', async () => {
    const site = makeSite(HOME, {
      [PAGE_A]: {},
      [PAGE_B]: { hreflangOut: { en: PAGE_A, fr: PAGE_C } },
      [PAGE_C]: { hreflangOut: { en: PAGE_A } },
    });
    const result = await hreflangIncomingConflictRule.run(pageIn(PAGE_A, site));
    expect(result.status).toBe('pass');
    expect(result.details?.incomingCodes).toEqual(['en']);
  });

  it('passes when no other page annotates this URL', async () => {
    const site = makeSite(HOME, {
      [PAGE_A]: {},
      [PAGE_B]: { hreflangOut: { en: PAGE_B } },
    });
    const result = await hreflangIncomingConflictRule.run(pageIn(PAGE_A, site));
    expect(result.status).toBe('pass');
    expect(result.details?.incomingCodes).toEqual([]);
  });

  it('does not treat an x-default annotation as a conflicting code', async () => {
    const site = makeSite(HOME, {
      [PAGE_A]: {},
      [PAGE_B]: { hreflangOut: { en: PAGE_A } },
      [PAGE_C]: { hreflangOut: { 'x-default': PAGE_A } },
    });
    const result = await hreflangIncomingConflictRule.run(pageIn(PAGE_A, site));
    expect(result.status).toBe('pass');
  });

  it('ignores the page\'s own annotations - self-conflicts are the outgoing rule\'s job', async () => {
    const site = makeSite(HOME, {
      [PAGE_A]: { hreflangOut: { en: PAGE_A, fr: PAGE_A } },
    });
    const result = await hreflangIncomingConflictRule.run(pageIn(PAGE_A, site));
    expect(result.status).toBe('pass');
    expect(result.details?.incomingCodes).toEqual([]);
  });

  it('does not flag codes that differ only by case', async () => {
    const site = makeSite(HOME, {
      [PAGE_A]: {},
      [PAGE_B]: { hreflangOut: { en: PAGE_A } },
      [PAGE_C]: { hreflangOut: { EN: PAGE_A } },
    });
    const result = await hreflangIncomingConflictRule.run(pageIn(PAGE_A, site));
    expect(result.status).toBe('pass');
  });
});

describe('hreflangReciprocityRule', () => {
  it('reports unmeasured without crawl state', async () => {
    const result = await hreflangReciprocityRule.run(
      createTestContext('<html></html>', { url: PAGE_A })
    );
    expect(result.weight).toBe(0);
  });

  it('passes when the page has no hreflang annotations', async () => {
    const site = makeSite(HOME, { [PAGE_A]: {} });
    const result = await hreflangReciprocityRule.run(pageIn(PAGE_A, site));
    expect(result.status).toBe('pass');
  });

  it('reports unmeasured when none of the targets were crawled', async () => {
    const site = makeSite(HOME, {
      [PAGE_A]: { hreflangOut: { fr: 'https://example.com/uncrawled' } },
    });
    const result = await hreflangReciprocityRule.run(pageIn(PAGE_A, site));
    expect(result.weight).toBe(0);
  });

  it('warns when a crawled target does not link back', async () => {
    const site = makeSite(HOME, {
      [PAGE_A]: { hreflangOut: { en: PAGE_A, fr: PAGE_B } },
      [PAGE_B]: { hreflangOut: { fr: PAGE_B } },
    });
    const result = await hreflangReciprocityRule.run(pageIn(PAGE_A, site));
    expect(result.status).toBe('warn');
    const missing = result.details?.missingReturn as Array<{ code: string; target: string }>;
    expect(missing).toEqual([{ code: 'fr', target: PAGE_B }]);
  });

  it('does not compare a copy whose canonical is the address the targets annotate', async () => {
    const COPY = `${PAGE_A}?ref=1`;
    const set = { en: PAGE_A, fr: PAGE_B, de: PAGE_C };
    const site = makeSite(HOME, {
      [COPY]: { canonical: PAGE_A, hreflangOut: set },
      [PAGE_A]: { canonical: PAGE_A, hreflangOut: set },
      [PAGE_B]: { hreflangOut: set },
      [PAGE_C]: { hreflangOut: set },
    });
    const result = await hreflangReciprocityRule.run(pageIn(COPY, site));
    expect(result).toMatchObject({ status: 'not-measured', reason: 'not-compared', details: { canonical: PAGE_A, annotateCanonical: 3 } });

    // A target that annotates neither address still lacks its return tag
    site.pages!.get(PAGE_C)!.hreflangOut = { de: PAGE_C };
    expect(await hreflangReciprocityRule.run(pageIn(COPY, site))).toMatchObject({
      status: 'warn',
      details: { missingReturn: [{ code: 'de', target: PAGE_C }], annotateCanonical: 2 },
    });
  });

  it('passes when all crawled targets reciprocate', async () => {
    const site = makeSite(HOME, {
      [PAGE_A]: { hreflangOut: { en: PAGE_A, fr: PAGE_B } },
      [PAGE_B]: { hreflangOut: { fr: PAGE_B, en: PAGE_A } },
    });
    const result = await hreflangReciprocityRule.run(pageIn(PAGE_A, site));
    expect(result.status).toBe('pass');
    expect(result.details?.uncheckedTargets).toBe(0);
  });

  it('passes with a mixed set: reciprocating crawled targets plus uncrawled ones', async () => {
    const site = makeSite(HOME, {
      [PAGE_A]: {
        hreflangOut: { en: PAGE_A, fr: PAGE_B, de: 'https://example.com/uncrawled' },
      },
      [PAGE_B]: { hreflangOut: { en: PAGE_A } },
    });
    const result = await hreflangReciprocityRule.run(pageIn(PAGE_A, site));
    expect(result.status).toBe('pass');
    expect(result.details?.uncheckedTargets).toBe(1);
  });

  it('falls back to parsing the annotations from the HTML when the page has no crawl record', async () => {
    const site = makeSite(HOME, {
      [PAGE_B]: { hreflangOut: {} },
    });
    const html = `<html><head><link rel="alternate" hreflang="fr" href="${PAGE_B}"></head></html>`;
    const result = await hreflangReciprocityRule.run(pageIn(PAGE_A, site, html));
    expect(result.status).toBe('warn');
  });
});

describe('hreflang targets that gave no page to read', () => {
  const crawl = (target: Partial<SitePageInfo>) => makeSite(HOME, { [PAGE_A]: { hreflangOut: { en: PAGE_A, fr: PAGE_B } }, [PAGE_B]: target });

  it.each([
    ['a bot check', { statusCode: 403, botProtected: true, noindex: true }],
    ['an error', { statusCode: 404, noindex: true }],
    ['a bad gateway', { statusCode: 502 }],
  ])('neither the return tag nor the noindex of %s is the target\'s own', async (_name, target) => {
    expect(await hreflangReciprocityRule.run(pageIn(PAGE_A, crawl(target)))).toMatchObject({ status: 'pass', details: { targetsCrawled: 1, uncheckedTargets: 1 } });
    expect((await hreflangToNoindexRule.run(pageIn(PAGE_A, crawl(target)))).status).toBe('not-measured');
  });

  it('a target that answers still counts', async () => {
    expect((await hreflangReciprocityRule.run(pageIn(PAGE_A, crawl({})))).status).toBe('warn');
    expect((await hreflangToNoindexRule.run(pageIn(PAGE_A, crawl({ noindex: true })))).status).toBe('fail');
  });
});

describe('which side of a missing return tag to change', () => {
  const advice = async (url: string, pages: Record<string, Partial<SitePageInfo>>, html?: string) => (await hreflangReciprocityRule.run(pageIn(url, makeSite(HOME, pages), html))).details?.recommendation;
  const LIST = 'https://example.com/list';

  it('a later page of a list that annotates the list has the wrong address itself', async () => {
    const page = `${LIST}?page=3`;
    const result = await advice(page, { [page]: { hreflangOut: { tr: LIST } }, [LIST]: {} }, '<html lang="tr"></html>');
    expect(result).toContain('Correct the annotation on this page: give tr the address of this page');
  });

  it('a site that chooses the language in the query is asked for the return tag', async () => {
    const page = `${LIST}?lang=tr`;
    const result = await advice(page, { [page]: { hreflangOut: { tr: page, en: LIST } }, [LIST]: {} }, '<html lang="tr"></html>');
    expect(result).toContain('Add reciprocal hreflang annotations');
  });

  it('a target that many pages of one language name is not the counterpart of each', async () => {
    const [one, two, front] = ['https://example.com/tr/1', 'https://example.com/tr/2', 'https://example.com/en/news'];
    const pages = { [one]: { hreflangOut: { tr: one, en: front } }, [two]: { hreflangOut: { tr: two, en: front } }, [front]: {} };
    expect(await advice(one, pages)).toContain(`A tag back from ${front} would not make it the counterpart`);
  });

  it('versions in several languages, or for several regions, do share one', async () => {
    const [tr, de, front] = ['https://example.com/tr/', 'https://example.com/de/', 'https://example.com/en/'];
    const languages: Record<string, Partial<SitePageInfo>> = { [tr]: { hreflangOut: { tr, en: front } }, [de]: { hreflangOut: { de, en: front } }, [front]: {} };
    expect(await advice(tr, languages)).toContain('Add reciprocal');
    const [at, ch] = ['https://example.com/at/', 'https://example.com/ch/'];
    const set = { 'de-AT': at, 'de-CH': ch, en: front };
    expect(await advice(at, { [at]: { hreflangOut: set }, [ch]: { hreflangOut: set }, [front]: {} })).toContain('Add reciprocal');
  });
});

describe('hreflangTargetCanonicalizedRule (advisory)', () => {
  it('is not measured without crawl state', async () => {
    const result = await hreflangTargetCanonicalizedRule.run(createTestContext('<html></html>', { url: PAGE_A }));
    expect(result.status).toBe('not-measured');
    expect(result.reason).toBe('needs-crawl');
  });

  it('warns when a target names another URL as canonical, naming the first', async () => {
    const site = makeSite(HOME, {
      [PAGE_A]: { hreflangOut: { en: PAGE_A, fr: PAGE_B } },
      [PAGE_B]: { canonical: PAGE_C },
    });
    const result = await hreflangTargetCanonicalizedRule.run(pageIn(PAGE_A, site));
    expect(result.status).toBe('warn');
    expect(result.message).toContain(`fr points at ${PAGE_B}, which names ${PAGE_C}`);
    expect(result.details?.flagged).toEqual([{ hreflang: 'fr', url: PAGE_B, canonical: PAGE_C }]);
  });

  it('passes targets that are their own canonical or declare none', async () => {
    const site = makeSite(HOME, {
      [PAGE_A]: { hreflangOut: { en: PAGE_A, fr: PAGE_B, de: PAGE_C } },
      [PAGE_B]: { canonical: PAGE_B },
      [PAGE_C]: {},
    });
    const result = await hreflangTargetCanonicalizedRule.run(pageIn(PAGE_A, site));
    expect(result.status).toBe('pass');
    expect(result.details?.checked).toBe(2);
  });

  it('leaves the self-annotation to the scored check', async () => {
    const site = makeSite(HOME, {
      [PAGE_A]: { canonical: PAGE_C, hreflangOut: { en: PAGE_A } },
    });
    const result = await hreflangTargetCanonicalizedRule.run(pageIn(PAGE_A, site));
    expect(result.status).toBe('not-measured');
    expect(result.reason).toBe('not-applicable');
  });

  it('counts uncrawled targets and ones that got no answer as unknown, never as canonical', async () => {
    const site = makeSite(HOME, {
      [PAGE_A]: { hreflangOut: { fr: PAGE_B, de: 'https://example.com/uncrawled' } },
      [PAGE_B]: { statusCode: 0, canonical: PAGE_C },
    });
    const result = await hreflangTargetCanonicalizedRule.run(pageIn(PAGE_A, site));
    expect(result.status).toBe('not-measured');
    expect(result.reason).toBe('could-not-verify');
    expect(result.details?.notCrawled).toBe(2);
  });

  it('leaves a target that answered with an error or looped to the broken-target checks', async () => {
    const LOOP = 'https://example.com/loop';
    const site = makeSite(HOME, {
      [PAGE_A]: { hreflangOut: { fr: PAGE_B, de: LOOP, it: PAGE_C } },
      [PAGE_B]: { statusCode: 404 },
      [LOOP]: { statusCode: 301, redirectLoop: true },
      [PAGE_C]: {},
    });
    const result = await hreflangTargetCanonicalizedRule.run(pageIn(PAGE_A, site));
    expect(result).toMatchObject({ status: 'pass', details: { checked: 1, failed: 2 } });
    expect(result.details).not.toHaveProperty('notCrawled');

    // Every target failed: nothing is left unknown, so nothing to verify
    const allFailed = makeSite(HOME, {
      [PAGE_A]: { hreflangOut: { fr: PAGE_B } },
      [PAGE_B]: { statusCode: 500 },
    });
    const none = await hreflangTargetCanonicalizedRule.run(pageIn(PAGE_A, allFailed));
    expect(none).toMatchObject({ status: 'not-measured', reason: 'not-applicable', details: { checked: 0, failed: 1 } });
    expect(none.message).toContain('i18n-hreflang-to-broken');
  });

  it('knows the page by the URL that served it, as well as the one asked for', async () => {
    const OLD = 'https://example.com/a-old';
    const site = makeSite(HOME, {
      [OLD]: { hreflangOut: { en: PAGE_A, fr: PAGE_B } },
      [PAGE_A]: { canonical: PAGE_C },
      [PAGE_B]: {},
    });
    const context = createTestContext('<html></html>', { url: OLD, finalUrl: PAGE_A, site });
    const result = await hreflangTargetCanonicalizedRule.run(context);
    expect(result.status).toBe('pass');
    expect(result.details).toEqual({ checked: 1 });
  });

  it('leaves a target that redirects to another page to the redirect check', async () => {
    const site = makeSite(HOME, {
      [PAGE_A]: { hreflangOut: { fr: PAGE_B, de: PAGE_C } },
      // Fetched through its redirect: the record is the page it landed on
      [PAGE_B]: { canonical: 'https://example.com/b-new' },
      [PAGE_C]: {},
    });
    site.redirectTargetByUrl = new Map([[PAGE_B, 'https://example.com/b-new']]);
    const result = await hreflangTargetCanonicalizedRule.run(pageIn(PAGE_A, site));
    expect(result.status).toBe('pass');
    expect(result.details).toEqual({ checked: 1, redirecting: 1 });

    // Status-checked rather than fetched: the first response says where it goes
    const checkedOnly = makeSite(HOME, { [PAGE_A]: { hreflangOut: { fr: PAGE_B } } });
    checkedOnly.formStatus = new Map([[PAGE_B, { status: 301, location: PAGE_C }], [PAGE_C, { status: 200 }]]);
    const alone = await hreflangTargetCanonicalizedRule.run(pageIn(PAGE_A, checkedOnly));
    expect(alone).toMatchObject({ status: 'not-measured', reason: 'not-applicable', details: { checked: 0, redirecting: 1 } });
  });

  it('says which unread targets robots.txt keeps the crawl from, and which are on another site', async () => {
    const robotsTxt: RobotsSnapshot = {
      url: 'https://example.com/robots.txt',
      origin: 'https://example.com',
      outcome: 'ok',
      status: 200,
      content: 'User-agent: *\nDisallow: /de/\n',
    };
    const site = makeSite(HOME, {
      [PAGE_A]: { hreflangOut: { de: 'https://example.com/de/', fr: 'https://example.fr/', it: 'https://example.com/it/' } },
    });
    const result = await hreflangTargetCanonicalizedRule.run(
      createTestContext('<html></html>', { url: PAGE_A, site, robotsTxt })
    );
    expect(result).toMatchObject({
      status: 'not-measured',
      reason: 'could-not-verify',
      details: { checked: 0, robotsBlocked: 1, otherOrigin: 1, notCrawled: 1 },
    });

    const blockedOnly = makeSite(HOME, { [PAGE_A]: { hreflangOut: { de: 'https://example.com/de/' } } });
    const blocked = await hreflangTargetCanonicalizedRule.run(
      createTestContext('<html></html>', { url: PAGE_A, site: blockedOnly, robotsTxt })
    );
    expect(blocked).toMatchObject({ status: 'not-measured', reason: 'not-applicable', details: { robotsBlocked: 1 } });
  });

  it('is advisory', () => {
    expect(hreflangTargetCanonicalizedRule.advisory).toBe(true);
  });
});
