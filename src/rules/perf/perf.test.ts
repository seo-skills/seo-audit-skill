import { describe, it, expect } from 'vitest';
import { lcpRule } from './lcp.js';
import { clsRule } from './cls.js';
import { fcpRule } from './fcp.js';
import { ttfbRule } from './ttfb.js';
import { inpRule } from './inp.js';
import { responseTimeRule } from './response-time.js';
import { evaluateGate } from '../../scoring/gate.js';
import { jsFileSizeRule } from './js-file-size.js';
import { cssFileSizeRule } from './css-file-size.js';
import { inlineCssSizeRule } from './inline-css-size.js';
import { calculateCategoryScore } from '../../scoring/scoring.js';
import type { AuditContext, CoreWebVitals, RuleResult } from '../../types.js';
import * as cheerio from 'cheerio';

const HTML = '<html><body><p>Fixture</p></body></html>';

function createContext(cwv: CoreWebVitals): AuditContext {
  return {
    url: 'https://example.com/',
    html: HTML,
    $: cheerio.load(HTML),
    headers: {},
    links: [],
    images: [],
    statusCode: 200,
    responseTime: 100,
    cwv,
    invalidLinks: [],
    specialLinks: [],
    figures: [],
    inlineSvgs: [],
    pictureElements: [],
  };
}

const cwvRules = [
  { name: 'cwv-lcp', rule: lcpRule },
  { name: 'cwv-cls', rule: clsRule },
  { name: 'cwv-fcp', rule: fcpRule },
  { name: 'cwv-ttfb', rule: ttfbRule },
  { name: 'cwv-inp', rule: inpRule },
];

describe('Core Web Vitals rules with no measurement', () => {
  it.each(cwvRules)('$name carries weight 0 when the metric is absent', async ({ rule }) => {
    const result = await rule.run(createContext({}));
    expect(result.weight).toBe(0);
  });

  it('scores a category the same whether or not CWV were measured', async () => {
    // Running with --no-cwv must not cost a site points. An unmeasured metric
    // is not evidence of a slow page.
    const unmeasured: RuleResult[] = [];
    for (const { rule } of cwvRules) {
      unmeasured.push(await rule.run(createContext({})));
    }

    const otherPerfRules: RuleResult[] = [
      { ruleId: 'perf-brotli', status: 'pass', message: '', score: 100, weight: 10 },
      { ruleId: 'perf-http2', status: 'pass', message: '', score: 100, weight: 10 },
    ];

    expect(calculateCategoryScore([...otherPerfRules, ...unmeasured])).toBe(
      calculateCategoryScore(otherPerfRules)
    );
  });
});

describe('Core Web Vitals rules with measurements', () => {
  it('still scores normally when metrics are present', async () => {
    const good = createContext({ lcp: 1200, cls: 0.02, fcp: 900, ttfb: 300 });

    for (const { rule } of cwvRules.filter((r) => r.name !== 'cwv-inp')) {
      const result = await rule.run(good);
      expect(result.status).toBe('pass');
      expect(result.weight).toBeUndefined();
    }
  });

  it('fails a genuinely bad metric rather than skipping it', async () => {
    const result = await lcpRule.run(createContext({ lcp: 9000 }));
    expect(result.status).toBe('fail');
    expect(result.weight).toBeUndefined();
  });

  it('reports a synthetic INP as unweighted, however fast it is', async () => {
    // 8ms would be a great INP, but the crawler produced it by clicking an
    // arbitrary element. Scoring it would give a manufactured number the same
    // authority as field data.
    const result = await inpRule.run(createContext({ inp: 8, inpSynthetic: true }));

    expect(result.weight).toBe(0);
    expect(result.message).toContain('synthetic');
    expect(result.details?.synthetic).toBe(true);
  });

  it('does not ask for a simulated interaction that was made', async () => {
    const result = await inpRule.run(createContext({ inpNotReported: true }));
    expect(result).toMatchObject({ status: 'not-measured', weight: 0 });
    expect(result.message).toContain('the browser reported no response time');
    expect((await inpRule.run(createContext({}))).message).toContain('or --simulate-interaction');
  });

  it('scores a non-synthetic INP normally', async () => {
    const result = await inpRule.run(createContext({ inp: 8 }));

    expect(result.status).toBe('pass');
    // Unset, so the runner applies the rule's declared weight — unlike the
    // synthetic case, which pins it to 0.
    expect(result.weight).toBeUndefined();
    expect(result.details?.synthetic).toBeUndefined();
  });
});

describe('time to first byte: one source, web.dev 800/1800', () => {
  const statusAt = async (ms: number) => (await responseTimeRule.run({ ...createContext({}), responseTime: ms })).status;

  it('passes 800ms or less without a render, where 500ms used to warn', async () => {
    expect(await statusAt(650)).toBe('pass');
    expect(await statusAt(800)).toBe('pass');
    expect(await statusAt(801)).toBe('warn');
  });

  it('warns up to 1800ms and fails past it, where 1000ms used to fail', async () => {
    expect(await statusAt(1200)).toBe('warn');
    expect(await statusAt(1800)).toBe('warn');
    expect(await statusAt(1801)).toBe('fail');
  });

  it('calls it one sample, not field data', async () => {
    const result = await responseTimeRule.run({ ...createContext({}), responseTime: 300 });
    expect(result.message).toContain('one sample from the network this audit ran on');
  });

  it('leaves a rendered page to cwv-ttfb, so a slow server is counted once', async () => {
    const context = { ...createContext({ ttfb: 1200 }), responseTime: 1250 };
    const result = await responseTimeRule.run(context);
    expect(result.status).toBe('not-measured');
    expect(result.reason).toBe('not-applicable');
    expect((await ttfbRule.run(context)).status).toBe('warn');
  });

  it('a fail_ci gate on perf-response-time passes a render run, where cwv-ttfb holds the verdict', async () => {
    const result = await responseTimeRule.run({ ...createContext({ ttfb: 2500 }), responseTime: 2600 });
    const gate = evaluateGate(
      {
        url: 'https://example.com/',
        overallScore: 90,
        timestamp: '2026-12-09T00:00:00.000Z',
        crawledPages: 1,
        categoryResults: [
          {
            categoryId: 'perf',
            score: 90,
            passCount: 0,
            warnCount: 0,
            failCount: 0,
            results: [{ ...result, details: { ...result.details, pageUrl: 'https://example.com/' } }],
          },
        ],
      },
      { failUnder: 70, overrides: { 'perf-response-time': { fail_ci: true } } }
    );
    expect(gate.exitCode).toBe(0);
    expect(gate.unevaluated).toEqual([]);
  });

  it('cwv-ttfb counts exactly 800ms as good, and weighs no more than perf-response-time', async () => {
    expect((await ttfbRule.run(createContext({ ttfb: 800 }))).status).toBe('pass');
    expect((await ttfbRule.run({ ...createContext({ ttfb: 1801 }), responseTime: 1801 })).status).toBe('fail');
    expect(ttfbRule.weight).toBe(7);
    expect(responseTimeRule.weight).toBe(7);
  });
});

describe('inline script and style size: advisory hints, apart from the stylesheet count', () => {
  const page = (body: string) => {
    const html = `<html><head>${body}</head><body></body></html>`;
    return { ...createContext({}), html, $: cheerio.load(html) };
  };
  const css = (kb: number) => `<style>${'a{b:c}'.repeat(Math.ceil((kb * 1024) / 6))}</style>`;

  it('inline JavaScript and inline CSS move no score', () => {
    expect(jsFileSizeRule.advisory).toBe(true);
    expect(inlineCssSizeRule.advisory).toBe(true);
    // How many stylesheets hold back the page is scored; how large the inline CSS is, is not
    expect(cssFileSizeRule.advisory).toBeFalsy();
  });

  it('the stylesheet count ignores inline CSS: 120KB of it no longer fails perf-css-file-size', async () => {
    const result = await cssFileSizeRule.run(page(css(120)));
    expect(result.status).toBe('pass');
  });

  it('the stylesheet count still warns past 3 files and fails past 6', async () => {
    const links = (n: number) => Array.from({ length: n }, (_, i) => `<link rel="stylesheet" href="/s${i}.css">`).join('');
    expect((await cssFileSizeRule.run(page(links(4)))).status).toBe('warn');
    expect((await cssFileSizeRule.run(page(links(7)))).status).toBe('fail');
  });

  it('perf-inline-css-size reports inline CSS in bytes', async () => {
    expect((await inlineCssSizeRule.run(page(css(10)))).status).toBe('pass');
    expect((await inlineCssSizeRule.run(page(css(60)))).status).toBe('warn');
    expect((await inlineCssSizeRule.run(page(css(120)))).status).toBe('fail');
    // 30,000 two-byte characters are 60,000 bytes: over 50KB, though only 29KB of characters
    const wide = await inlineCssSizeRule.run(page(`<style>/*${'é'.repeat(30_000)}*/</style>`));
    expect(wide.status).toBe('warn');
    expect(wide.details?.totalBytes).toBeGreaterThan(60_000);
  });
});
