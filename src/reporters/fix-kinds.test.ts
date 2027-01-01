/**
 * A check that finds several kinds of thing says what to do about the kind it
 * found, on every surface. Each finding here is what the rule itself says of a
 * page, so a rule that changes its details breaks its line.
 */
import { describe, expect, it } from 'vitest';
import '../rules/loader.js';
import { getRuleById } from '../rules/registry.js';
import { buildCategoryResult } from '../scoring/scoring.js';
import { createTestContext } from '../testing/test-context.js';
import type { AssetInfo, AuditContext, AuditResult, RuleResult } from '../types.js';
import { splitFix } from './fix-brief.js';
import { fixFirst } from './fix-first.js';
import { RULES_WITH_KINDS, fixForKind } from './fix-kinds.js';
import { FIX_SUGGESTIONS, getFixSuggestion } from './fix-suggestions.js';
import { renderHtmlReport } from './html-reporter.js';
import { renderLlmReport } from './llm-reporter.js';
import { renderMarkdownReport } from './markdown-reporter.js';

const PAGE = 'https://example.com/';
const run = async (ruleId: string, html: string, more: Partial<AuditContext> = {}): Promise<RuleResult> => {
  const result = await getRuleById(ruleId)!.run(createTestContext(html, { url: PAGE, ...more }));
  expect(['fail', 'warn'], `${ruleId}: ${result.message}`).toContain(result.status);
  return { ...result, details: { ...result.details, pageUrl: PAGE } };
};
const headline = (result: RuleResult) => splitFix(getFixSuggestion(result.ruleId, result)).headline;
const general = (ruleId: string) => splitFix(FIX_SUGGESTIONS[ruleId]!).headline;

const image = (url: string, type: string, bytes: number) =>
  ({ url, resourceType: 'image', statusCode: 200, headers: { 'content-type': type, 'content-length': String(bytes) }, fromCache: false }) as unknown as AssetInfo;
const LARGE = image(`${PAGE}hero.webp`, 'image/webp', 194 * 1024);
const BMP = image(`${PAGE}scan.bmp`, 'image/bmp', 9000);

const lcp = (tag: string, more: object = {}) => ({ cwv: { lcp: 1800, lcpElement: tag, lcpResourceUrl: `${PAGE}hero.jpg`, lcpNode: { tag, currentSrc: `${PAGE}hero.jpg`, ...more } } }) as Partial<AuditContext>;
const slowBy = (largest: string) => ({ cwv: { lcp: 4000, lcpParts: { ttfb: 100, loadDelay: 100, loadTime: 100, renderDelay: 100, [largest]: 3000 } } }) as Partial<AuditContext>;
const ledger = (transferBytes: number, decodedBytes: number) =>
  ({ resourceLedger: { totals: { requests: 9, transferBytes, decodedBytes }, byType: {}, document: { url: PAGE, transferBytes, decodedBytes } } }) as unknown as Partial<AuditContext>;
const face = (more = '') => Array.from({ length: 9 }, (_, i) => `@font-face{font-family:F${i};src:url(/f${i}.woff2);${more}}`).join('');
const words = (n: number) => Array.from({ length: n }, (_, i) => `w${(i * 7919).toString(36)}${(i * 104729).toString(36)}`).join(' ');

/** What the page has, and the headline over its finding; null is the check's general one */
const FOUND: Array<[string, string, () => Promise<RuleResult>, RegExp | null]> = [
  ['perf-image-encoding', 'a large WebP', () => run('perf-image-encoding', '', { assets: [LARGE] }), /^Compress the images transferred at over 100KB$/],
  ['perf-image-encoding', 'a BMP', () => run('perf-image-encoding', '', { assets: [BMP] }), null],
  ['perf-image-encoding', 'a BMP and a large WebP', () => run('perf-image-encoding', '', { assets: [BMP, LARGE] }), null],
  ['perf-font-loading', 'Google Fonts without swap', () => run('perf-font-loading', '<head><link rel="preload" as="font" href="/a.woff2"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter"></head>'), /^Add display=swap to the Google Fonts URL/],
  ['perf-font-loading', '@font-face without font-display', () => run('perf-font-loading', '<style>@font-face{font-family:A;src:url(/a.woff2)}</style>'), /^Add font-display$|^Add font-display: swap/],
  ['perf-font-loading', 'no preload', () => run('perf-font-loading', '<style>@font-face{font-family:A;src:url(/a.woff2);font-display:swap}</style>'), /^Preload the font the first screen needs/],
  ['perf-font-loading', 'too many fonts alone', () => run('perf-font-loading', `<head><link rel="preload" as="font" href="/f1.woff2"><style>${face('font-display:swap')}</style></head>`), /^Remove the @font-face rules/],
  ['perf-render-blocking', 'scripts', () => run('perf-render-blocking', '<head><script src="/a.js"></script><script src="/b.js"></script><script src="/c.js"></script><script src="/d.js"></script></head>'), null],
  ['perf-render-blocking', 'a large inline script', () => run('perf-render-blocking', `<head><script>${'var a=1;'.repeat(20_000)}</script></head>`), /^Move large inline scripts out of the head$/],
  ['perf-render-blocking', 'stylesheets', () => run('perf-render-blocking', `<head>${Array.from({ length: 7 }, (_, i) => `<link rel="stylesheet" href="/${i}.css">`).join('')}</head>`), /^Load fewer stylesheets in the head$/],
  ['perf-dom-size', 'many elements', () => run('perf-dom-size', `<body>${'<div><i></i></div>'.repeat(900)}</body>`), null],
  ['perf-dom-size', 'deep nesting', () => run('perf-dom-size', `<body>${'<div>'.repeat(60)}a${'</div>'.repeat(60)}</body>`), /^Nest elements less deeply$/],
  ['perf-dom-size', 'one long list', () => run('perf-dom-size', `<body><ul>${'<li>a</li>'.repeat(90)}</ul></body>`), /^Shorten the element with too many children$/],
  ['perf-page-weight', 'a long page', () => run('perf-page-weight', `<body><p>${words(60_000)}</p></body>`), /^Split a very long page/],
  ['perf-page-weight', 'inline scripts', () => run('perf-page-weight', `<body><script>${words(60_000)}</script></body>`), null],
  ['perf-js-file-size', 'code', () => run('perf-js-file-size', `<script>${'var a=1;'.repeat(20_000)}</script>`), null],
  ['perf-js-file-size', 'page data', () => run('perf-js-file-size', `<script>self.__next_f.push([1,"${'a b c '.repeat(30_000)}"])</script>`), /^Send less data with the page$/],
  ['perf-download-weight', 'a heavy page', () => run('perf-download-weight', '', ledger(5000 * 1024, 1000)), /^Cut what the page downloads$/],
  ['perf-download-weight', 'one file over 2 MB', () => run('perf-download-weight', '', ledger(1000, 3 * 1024 * 1024)), /^Keep the HTML and each script or stylesheet under 2 MB decoded$/],
  ['perf-lcp-subparts', 'the server', () => run('perf-lcp-subparts', '', slowBy('ttfb')), /^Answer the page request faster$/],
  ['perf-lcp-subparts', 'an image found late', () => run('perf-lcp-subparts', '', slowBy('loadDelay')), /^Let the browser find the LCP image sooner$/],
  ['perf-lcp-subparts', 'a large file', () => run('perf-lcp-subparts', '', slowBy('loadTime')), /^Make the LCP image quicker to download$/],
  ['perf-lcp-subparts', 'a late drawing', () => run('perf-lcp-subparts', '', slowBy('renderDelay')), /^Show the LCP element as soon as it is there$/],
  ['perf-lcp-hints', 'an image without priority', () => run('perf-lcp-hints', '<img src="/hero.jpg">', lcp('img')), /^Add fetchpriority="high" to the LCP image$/],
  ['perf-lcp-hints', 'an image a script adds', () => run('perf-lcp-hints', '<p>a</p>', lcp('img')), /^Put the LCP image in the HTML as an <img>, or preload it$/],
  ['perf-lcp-hints', 'a CSS background', () => run('perf-lcp-hints', '<div style="background:url(/hero.jpg)"></div>', lcp('div')), /^Preload the LCP image with/],
  ['perf-lcp-hints', 'a video poster', () => run('perf-lcp-hints', '<video poster="/hero.jpg"></video>', lcp('video')), /^Preload the LCP image with/],
  ['perf-lcp-hints', 'one preloaded and lazy', () => run('perf-lcp-hints', '<head><link rel="preload" as="image" href="/hero.jpg" fetchpriority="high"></head><img src="/hero.jpg" loading="lazy">'), /^Remove loading="lazy" from the image the page preloads$/],
];

describe('the text for the kind of finding', () => {
  it.each(FOUND)('%s: %s', async (ruleId, _what, judge, expected) => {
    const result = await judge();
    if (expected) expect(headline(result)).toMatch(expected);
    else expect([fixForKind(result), headline(result)]).toEqual([null, general(ruleId)]);
  });

  it('speaks of every kind for a check that failed on some pages and warned on others', async () => {
    const result = await run('perf-image-encoding', '', { assets: [LARGE] });
    expect(fixForKind({ ...result, failedPages: 0, warnedPages: 3 })).toContain('Compress');
    expect(fixForKind({ ...result, failedPages: 1, warnedPages: 3 })).toBeNull();
    // As a report's finding holds the two
    expect(getFixSuggestion(result.ruleId, { ...result, split: { failed: 1, warned: 3 } })).toBe(FIX_SUGGESTIONS[result.ruleId]);
  });

  it('covers every check that has kinds, and keeps the general text where the kind is not known', () => {
    const covered = new Set(FOUND.filter(([, , , expected]) => expected).map(([ruleId]) => ruleId));
    // The kinds told by the check's own advice are in own-advice.test.ts
    expect(RULES_WITH_KINDS.filter((ruleId) => !covered.has(ruleId) && /^(?:perf|images)-/.test(ruleId))).toEqual(['images-picture-element']);
    expect(fixForKind({ ruleId: 'images-picture-element', details: { suggestion: 'They hold no image and no <source>' } })).toContain('<figure>');
    for (const ruleId of RULES_WITH_KINDS) {
      expect(getRuleById(ruleId), ruleId).toBeTruthy();
      expect(getFixSuggestion(ruleId), ruleId).toBe(FIX_SUGGESTIONS[ruleId]);
      expect(getFixSuggestion(ruleId, { message: '' }), ruleId).toBe(FIX_SUGGESTIONS[ruleId]);
    }
  });

  it('is the text of a whole audit only where all its pages have that kind', async () => {
    const [large, bmp] = await Promise.all([LARGE, BMP].map((asset) => run('perf-image-encoding', '', { assets: [asset] })));
    const first = (...results: RuleResult[]) => fixFirst({ url: PAGE, overallScore: 80, crawledPages: 2, timestamp: '', categoryResults: [buildCategoryResult('perf', results)] }).fixes[0]!.fix;
    expect(first(large!, large!)).toBe(getFixSuggestion('perf-image-encoding', large));
    expect(first(large!, bmp!)).toBe(getFixSuggestion('perf-image-encoding'));
    // Of one status and of two kinds
    const [server, late] = await Promise.all(['ttfb', 'loadDelay'].map((part) => run('perf-lcp-subparts', '', slowBy(part))));
    expect(server!.status).toBe(late!.status);
    expect(first(server!, late!)).toBe(getFixSuggestion('perf-lcp-subparts'));
  });
});

describe('a large WebP file, on every surface', () => {
  const GENERAL = 'Replace BMP/TIFF';
  const OWN = 'Compress the images transferred at over 100KB';
  const stored = async (assets: AssetInfo[]) => {
    const result = await run('perf-image-encoding', '', { assets });
    return { url: PAGE, overallScore: 80, crawledPages: 1, timestamp: '2026-12-27T00:00:00.000Z', categoryResults: [buildCategoryResult('perf', [result])] } as AuditResult;
  };

  it('has its own advice in the reports, and never that of a BMP', async () => {
    const audit = await stored([LARGE]);
    for (const render of [renderMarkdownReport, renderHtmlReport, (one: AuditResult) => renderLlmReport(one)]) {
      const text = (render as (one: AuditResult) => string)(audit);
      expect(text).toContain(OWN);
      expect(text).not.toContain(GENERAL);
    }
  });
});
