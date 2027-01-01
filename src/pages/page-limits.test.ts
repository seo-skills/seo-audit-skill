/** The limits shown beside a page's numbers are the ones the checks really use */
import { describe, expect, it } from 'vitest';
import '../rules/loader.js';
import { getRuleById } from '../rules/registry.js';
import { createTestContext } from '../testing/test-context.js';
import { PAGE_METRICS } from './page-metrics.js';
import { PAGE_LIMITS, isPastLimit, type PageLimit } from './page-limits.js';
import type { AuditContext, SiteContext } from '../types.js';

const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');
const main = (inner: string) => `<html><head><title>A page about words</title></head><body><main>${inner}</main></body></html>`;
const sized = (tag: string, bytes: number) => createTestContext(`<html><head><${tag}>${'a'.repeat(bytes)}</${tag}></head><body></body></html>`);
const cwv = (values: AuditContext['cwv']) => createTestContext('<p>x</p>', { cwv: values });
/** This many elements, no more than 50 under one */
const nodes = (n: number) => createTestContext(`<html><head></head><body>${groups(n)}</body></html>`);
const groups = (n: number): string => (n <= 0 ? '' : `<div>${'<i></i>'.repeat(Math.min(49, n - 1))}</div>${groups(n - 50)}`);

/** A page on which the metric reads this value; where one cannot be made to the unit, the rule's own test covers it */
const PAGE_WITH: Record<string, (value: number) => AuditContext> = {
  lcp_ms: (lcp) => cwv({ lcp }),
  cls: (cls) => cwv({ cls }),
  inp_ms: (inp) => cwv({ inp }),
  fcp_ms: (fcp) => cwv({ fcp }),
  // As slow in the audit's own request: two readings that disagree are not judged
  ttfb_ms: (ttfb) => ({ ...cwv({ ttfb }), responseTime: ttfb }),
  response_ms: (responseTime) => createTestContext('<p>x</p>', { responseTime }),
  size_bytes: (bytes) => createTestContext('a'.repeat(bytes)),
  html_transfer_bytes: (transferBytes) =>
    createTestContext('<p>x</p>', { resourceLedger: { totals: { requests: 1, transferBytes, decodedBytes: 1e7 }, byType: {}, document: { url: 'https://example.com/', transferBytes, decodedBytes: 1e7 } } as unknown as AuditContext['resourceLedger'] }),
  inline_js_bytes: (bytes) => sized('script', bytes),
  inline_css_bytes: (bytes) => sized('style', bytes),
  dom_nodes: nodes,
  dom_max_children: (n) => createTestContext(`<html><head></head><body><div>${'<i></i>'.repeat(n)}</div></body></html>`),
  word_count: (n) => createTestContext(main(`<p>${words(n)}</p>`)),
  title_words: (n) => createTestContext(`<html><head><title>${words(n)}</title></head></html>`),
  description_length: (n) => createTestContext(`<html><head><meta name="description" content="${'a'.repeat(n)}"></head></html>`),
  // Only an article is held to it, for the links in its paragraphs
  links_per_100_words: (n) => createTestContext(main(`<p>${words(1000 - Math.round(n * 10))} ${'<a href="/x">word</a> '.repeat(Math.round(n * 10))}</p>`), { url: 'https://example.com/blog/post' }),
  url_length: (n) => createTestContext('<p>x</p>', { url: `https://example.com/${'a'.repeat(n - 20)}` }),
  url_parameters: (n) => createTestContext('<p>x</p>', { url: `https://example.com/?${Array.from({ length: n }, (_, i) => `p${i}=1`).join('&')}` }),
  depth: (n) => createTestContext('<p>x</p>', { site: { normalize: (url: string) => url, depthByUrl: new Map([['https://example.com/', n]]), entryUrl: 'https://example.com/start', pageCount: 9 } as unknown as SiteContext }),
};

/** The smallest step the metric moves in, on the test's page */
const STEP: Record<string, number> = { cls: 0.001, links_per_100_words: 0.1 };
const verdict = async (name: string, limit: PageLimit, value: number) => (await getRuleById(limit.ruleId)!.run(PAGE_WITH[name]!(value))).status;

describe("a page's limits", () => {
  it('name checks that exist and read that number', () => {
    for (const [name, { ruleId }] of Object.entries(PAGE_LIMITS)) {
      expect(getRuleById(ruleId), name).toBeDefined();
      const metric = PAGE_METRICS.find((one) => one.name === name);
      if (metric) expect(metric.ruleId, name).toBe(ruleId);
    }
  });

  it.each(Object.entries(PAGE_LIMITS).filter(([name]) => PAGE_WITH[name]))('%s: the check passes at the limit and not past it', async (name, limit) => {
    const step = STEP[name] ?? 1;
    if (limit.max !== undefined) {
      const last = limit.under ? limit.max - step : limit.max;
      expect(await verdict(name, limit, last)).toBe('pass');
      expect(await verdict(name, limit, last + step)).toBe('warn');
      if (limit.fail !== undefined) {
        expect(await verdict(name, limit, limit.fail)).toBe('warn');
        expect(await verdict(name, limit, limit.fail + step)).toBe('fail');
      }
    }
    if (limit.min !== undefined) {
      expect(await verdict(name, limit, limit.min)).toBe('pass');
      expect(await verdict(name, limit, limit.min - step)).toBe('warn');
      if (limit.fail !== undefined) {
        expect(await verdict(name, limit, limit.fail)).toBe('warn');
        expect(await verdict(name, limit, limit.fail - step)).toBe('fail');
      }
    }
  });

  it('says which side a number is on', () => {
    expect([2500, 2501].map((value) => isPastLimit(value, PAGE_LIMITS['lcp_ms']!))).toEqual([true, true]);
    expect([800, 801].map((value) => isPastLimit(value, PAGE_LIMITS['response_ms']!))).toEqual([false, true]);
    expect([299, 300].map((value) => isPastLimit(value, PAGE_LIMITS['word_count']!))).toEqual([true, false]);
  });
});
