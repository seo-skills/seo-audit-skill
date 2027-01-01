/**
 * What a finding says of its cause, and what is left out of the score because
 * the site has nothing to gain or nothing to set.
 */
import { afterEach, describe, expect, it } from 'vitest';
import './loader.js';
import { createTestContext } from '../testing/test-context.js';
import { tempDatabase } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { getAuditDetail } from '../dashboard/queries.js';
import { aggregateResult } from '../dashboard/aggregate.js';
import { renderMarkdownReport } from '../reporters/markdown-reporter.js';
import { buildCategoryResult } from '../scoring/scoring.js';
import type { ContrastPair } from '../shared/contrast-pairs.js';
import type { UrlInfo } from '../net/url-service.js';
import type { AssetInfo, AuditContext, AuditResult, RuleResult } from '../types.js';
import { colorContrastRule } from './a11y/color-contrast.js';
import { duplicateIdRule } from './a11y/duplicate-id.js';
import { externalRedirectRule } from './links/external-redirect.js';
import { assetCachePolicyRule } from './perf/asset-cache-policy.js';
import { lazyAboveFoldRule } from './perf/lazy-above-fold.js';

const GREY: ContrastPair = { text: '#737373', background: '#0a0a0a', ratio: 4.17, needed: 4.5, elements: 3 };
const RED: ContrastPair = { text: '#cc4444', background: '#222222', ratio: 3.1, needed: 4.5, elements: 1 };

function contrast(...colors: ContrastPair[]) {
  const context = createTestContext('<html></html>');
  context.renderedHtml = '<html></html>';
  const violation = { id: 'color-contrast', impact: 'serious' as const, tags: ['wcag2aa'], help: 'Elements must have enough contrast', helpUrl: 'https://help.test', nodes: 4, targets: ['p.note'], ...(colors.length > 0 && { colors }) };
  context.probes = { axe: { version: '4.14.1', violations: [violation] } };
  return colorContrastRule.run(context);
}

describe('a11y-color-contrast', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()!();
  });

  it('names the colours, and says nothing of them where the render kept none', async () => {
    expect((await contrast(GREY, RED)).message).toContain('; colours: #737373 on #0a0a0a (4.17:1, needs 4.5:1) and 1 more pair');
    expect((await contrast()).message).not.toContain('colours:');
  });

  it('is told once for the site, with the pages of each pair, live, saved and unsaved', async () => {
    const on = async (page: string, ...colors: ContrastPair[]): Promise<RuleResult> => {
      const result = await contrast(...colors);
      return { ...result, weight: 8, details: { ...result.details, pageUrl: `https://example.com/${page}` } };
    };
    const rows = [await on('a', RED, GREY), await on('b', GREY), await on('c', GREY)];
    const audit: AuditResult = { url: 'https://example.com/', overallScore: 50, timestamp: '2026-12-05T00:00:00.000Z', crawledPages: 3, categoryResults: [buildCategoryResult('a11y', rows)] };
    const t = tempDatabase();
    cleanups.push(t.cleanup);
    const saved = saveAuditToDatabase(audit, { db: t.db });
    const stored = getAuditDetail(t.db, saved.auditId)!;
    for (const result of [audit, stored.result, aggregateResult(audit, stored.audit).result]) {
      const markdown = renderMarkdownReport(result).replace(/\\/g, '');
      expect(markdown.match(/^### `a11y-color-contrast`$/gm)).toHaveLength(1);
      expect(markdown).toContain('- **Colours to change:**\n  - #737373 on #0a0a0a (4.17:1, needs 4.5:1): 9 elements on 3 pages\n  - #cc4444 on #222222 (3.1:1, needs 4.5:1): 1 element on 1 page');
    }
  });
});

describe('a11y-duplicate-id', () => {
  const run = (html: string) => duplicateIdRule.run(createTestContext(`<body>${html}</body>`));
  const term = (text: string, use = 'aria-describedby') => `<a href="/x" ${use}="term-1">DNS</a><span id="term-1" hidden>${text}</span>`;

  it('warns where every copy of a description reads the same', async () => {
    const result = await run(term('Finds the address of a name') + term('Finds the  address of a name'));
    expect(result).toMatchObject({ status: 'warn', details: { breakingCount: 1, sameDescriptionCount: 1 } });
    expect(result.message).toContain('with the same text in every copy');
  });

  it('reads markup nested thousands deep', async () => {
    const deep = '<b id="term-1">a'.repeat(5000);
    expect((await run(`<a aria-describedby="term-1">DNS</a>${deep}`)).status).toBe('fail');
  });

  it.each([
    ['another text', term('One') + term('Two')],
    ['a picture with another name', term('<img alt="A">') + term('<img alt="B">')],
    ['no text at all', term('') + term('')],
    ['a name', term('One', 'aria-labelledby') + term('One', 'aria-labelledby')],
    ['a name on the element it describes', `<a href="/x" aria-labelledby="term-1" aria-describedby="term-1">DNS</a>${term('One')}${term('One')}`],
    ['a control', term('One', 'aria-controls') + term('One')],
    ['one broken beside it', `${term('One')}${term('One')}<label for="f">F</label><input id="f"><input id="f">`],
  ])('still fails with %s', async (_what, html) => {
    expect((await run(html)).status).toBe('fail');
  });
});

describe('perf-lazy-above-fold', () => {
  const run = (...boxes: Array<[width: number, height: number]>) => {
    const src = (i: number) => `https://example.com/${i}.webp`;
    return lazyAboveFoldRule.run(
      createTestContext('', {
        images: boxes.map((_, i) => ({ src: src(i), alt: '', hasAlt: true, isLazyLoaded: true })) as unknown as AuditContext['images'],
        cwv: { lcp: 700, lcpElement: 'p.intro', lcpNode: { tag: 'p' } } as AuditContext['cwv'],
        probes: { imageSizing: { screenHeight: 900, images: boxes.map(([width, height], i) => ({ src: src(i), naturalWidth: 704, naturalHeight: 704, width, height, top: 20 })) } },
      })
    );
  };

  it('does not score an avatar that is not the LCP element, and says it saw it', async () => {
    expect(await run([32, 32])).toMatchObject({ status: 'not-measured', reason: 'not-applicable', details: { smallLazyImages: ['https://example.com/0.webp'] } });
  });

  it('still warns of a larger one, alone or beside an avatar', async () => {
    expect((await run([400, 300])).status).toBe('warn');
    // A strip is no icon
    expect((await run([1200, 90])).status).toBe('warn');
    expect(await run([32, 32], [400, 300])).toMatchObject({ status: 'warn', details: { lazyAboveFoldCount: 1, lazyImages: ['https://example.com/1.webp'] } });
  });
});

describe('perf-asset-cache-policy', () => {
  const file = (url: string, resourceType = 'script'): AssetInfo => ({ url, resourceType, statusCode: 200, headers: { 'cache-control': 'max-age=60' }, redirectChain: [], redirectLoop: false });
  const run = (...assets: AssetInfo[]) => assetCachePolicyRule.run(createTestContext('', { assets }));
  const EMAIL = file('https://example.com/cdn-cgi/scripts/5c5dd728/cloudflare-static/email-decode.min.js');
  const BEACON = file('https://static.cloudflareinsights.com/beacon.min.js/v1');

  it('does not score files the CDN adds, and names them', async () => {
    const result = await run(EMAIL, BEACON);
    expect(result).toMatchObject({ status: 'not-measured', reason: 'not-applicable', details: { addedByCdnCount: 2, uncachedCount: 2 } });
    expect(result.message).toContain('email-decode.min.js');
  });

  it("still warns when one is the site's own or another domain's", async () => {
    expect((await run(EMAIL, file('https://example.com/app.js'))).status).toBe('warn');
    expect((await run(EMAIL, file('https://widget.test/w.js'))).status).toBe('warn');
  });

  it("takes the tag manager's report of a run for a measurement, and its script for a file", async () => {
    expect(await run(file('https://www.googletagmanager.com/a?id=GTM-X&v=3&t=t', 'image'))).toMatchObject({ status: 'pass', details: { measurementRequests: 1 } });
    expect((await run(file('https://www.googletagmanager.com/gtm.js?id=GTM-X'))).status).toBe('warn');
  });
});

describe('links-external-redirect', () => {
  it('says a site refused the check, not that it led to an error page', async () => {
    const from = 'https://social.example/in/jane/';
    const results = new Map([[from, { url: from, status: 999, finalUrl: from.slice(0, -1), verdict: 'blocked', headers: {}, contentType: null, contentLength: null } as UrlInfo]]);
    const links = [{ href: from, text: 'Jane', isInternal: false }] as AuditContext['links'];
    const result = await externalRedirectRule.run(createTestContext('', { links, externalLinks: { enabled: true, results, notChecked: new Set<string>(), linkedFrom: new Map() } }));
    expect(result).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', details: { refusedCount: 1 } });
    expect(result.message).toContain(`refused this check (first, ${from}, HTTP 999)`);
    expect(result.message).not.toContain('error page');
    expect(result.details).not.toHaveProperty('redirectedToErrorPage');
  });
});

describe('the Markdown report', () => {
  const report = (details: Record<string, unknown>) =>
    renderMarkdownReport({
      url: 'https://example.com/', overallScore: 50, timestamp: '2026-12-05T00:00:00.000Z', crawledPages: 2,
      categoryResults: [{ categoryId: 'links', score: 50, passCount: 0, warnCount: 1, failCount: 0, results: [{ ruleId: 'links-external-valid', status: 'warn', message: 'Found', score: 50, details }] }],
    });

  it('prints the entries of a long list, not the start of its JSON', () => {
    const links = Array.from({ length: 7 }, (_, i) => ({ href: `https://example.org/a-long-address-of-a-page/${i}`, statusCode: 404 }));
    const markdown = report({ brokenLinks: links, few: ['a', 'b'] });
    expect(markdown).toContain('  - brokenLinks:\n    - `href: https://example.org/a-long-address-of-a-page/0, statusCode: 404`');
    expect(markdown).toContain('    - and 2 more in the JSON report');
    expect(markdown).toContain('  - few: `["a","b"]`');
  });

  it('prints advice whole and says where every page is listed', () => {
    const advice = `${'Point each link at the page it names. '.repeat(6)}Done.`;
    // Markdown's own marks are escaped in it, a full stop too
    expect(report({ recommendation: advice }).replace(/\\(?=\.)/g, '')).toContain(advice);
    expect(report({})).toContain('the JSON report lists them all');
  });
});
