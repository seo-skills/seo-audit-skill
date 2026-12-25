/**
 * A render without the in-page collector or the phone-layout probes: what
 * the desktop app's hidden window returns when the collector cannot be
 * installed, read from the page's performance APIs afterwards (TTFB, FCP,
 * LCP and CLS values only) plus the desktop probes. Every rule that reads the
 * collector or the probes keeps the behaviour it has without them.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as cheerio from 'cheerio';
import { Auditor } from '../auditor.js';
import { createAuditContext } from '../crawler/fetcher.js';
import type { AuditResult, RuleResult } from '../types.js';
import type { PlaywrightFetchResult } from '../crawler/playwright-fetcher.js';
import type { AxeViolation } from './axe.js';
import { allResults } from '../test-results.js';
import '../rules/loader.js';

const PAGE = `<!doctype html><html lang="en"><head><title>Desktop render fixture</title>
<meta name="viewport" content="width=device-width, initial-scale=1"></head><body>
<img class="hero" src="/hero.jpg" loading="lazy" alt="Hero">
<p style="font-size:9px">Small print on the page.</p>
<a href="/b">Next</a></body></html>`;

const violation = (id: string): AxeViolation => ({
  id,
  impact: 'serious',
  tags: ['wcag2a'],
  help: `help for ${id}`,
  helpUrl: `https://dequeuniversity.com/rules/axe/4.14/${id}`,
  nodes: 1,
  targets: ['#x'],
});

/** The desktop app's fetcher output, shape for shape */
const desktopRender = async (): Promise<PlaywrightFetchResult> => ({
  html: PAGE,
  statusCode: 200,
  responseTime: 120,
  cwv: { ttfb: 300, fcp: 900, lcp: 3400, cls: 0.3 },
  probes: {
    // The image-sizing probe's result as the desktop window's page script
    // returns it: the displayed images and the count of hidden ones
    imageSizing: { images: [], loadedNotShown: 1, loadedNotShownSample: ['https://example.com/tab.jpg'] },
    axe: { version: '4.14.1', violations: [violation('marquee')] },
  },
});

let home = '';
let result: AuditResult;
const server = http.createServer((req, res) => {
  if (req.url === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(PAGE);
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found');
});

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-no-collector-'));
  process.env['SEOMATOR_HOME'] = home;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  result = await new Auditor({
    measureCwv: true,
    categories: ['perf', 'mobile', 'a11y', 'images'],
    browserFetcher: desktopRender,
  }).audit(`${origin}/`);
}, 60_000);

afterAll(() => {
  server.closeAllConnections();
  server.close();
  rmSync(home, { recursive: true, force: true });
});

const find = (ruleId: string): RuleResult => {
  const found = allResults(result).find((r) => r.ruleId === ruleId);
  if (!found) throw new Error(`no result for ${ruleId}`);
  return found;
};

describe('a render without the collector', () => {
  it('perf-lcp-hints and perf-lazy-above-fold guess the hero from the markup', () => {
    const hints = find('perf-lcp-hints');
    expect(hints.status).toBe('fail');
    expect(hints.details?.['measured']).toBeUndefined();
    const lazy = find('perf-lazy-above-fold');
    expect(lazy).toMatchObject({ status: 'fail', message: 'Hero image has loading="lazy" - this delays LCP' });
  });

  it('cwv-lcp and cwv-cls score the values without naming an element', () => {
    expect(find('cwv-lcp').message).toBe('LCP is 3.40s (needs improvement, should be under 2.5s)');
    expect(find('cwv-cls').message).toBe('CLS is 0.300 (poor, should be under 0.1)');
  });

  it('the sub-part and shift-cause rules say the render could not tell', () => {
    expect(find('perf-lcp-subparts')).toMatchObject({ status: 'not-measured', reason: 'probe-failed' });
    expect(find('perf-cls-unsized-image')).toMatchObject({ status: 'not-measured', reason: 'probe-failed' });
  });

  it('the mobile-friendly rules read the source', () => {
    for (const id of ['mobile-font-size', 'mobile-horizontal-scroll']) {
      expect(find(id).details?.['measured'], id).toBeUndefined();
    }
    // Touch targets fall back to axe's target-size on the desktop render
    expect(find('a11y-touch-targets').details?.['measured']).toBeUndefined();
    expect(find('a11y-touch-targets').details?.['engine']).toContain('axe-core');
  });

  it('the axe groups report the desktop render as before', () => {
    expect(find('a11y-axe-media').status).toBe('fail');
    expect(find('a11y-axe-names').status).toBe('pass');
  });

  it('the image rules read the image-sizing probe the desktop window runs', () => {
    expect(find('images-loaded-not-shown')).toMatchObject({ status: 'warn', details: { loadedNotShown: 1 } });
    // Hidden images are listed without their bytes: this renderer has no ledger
    expect(find('images-loaded-not-shown').details?.['sampleTransferBytes']).toBeUndefined();
    expect(find('images-oversized-delivery')).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
  });
});

describe('a render that reports no network facts', () => {
  // The desktop window returns no asset rows and no resource ledger
  it('perf-http2 falls back to the alt-svc header', () => {
    expect(find('perf-http2')).toMatchObject({ status: 'warn', details: { altSvc: 'not set' } });
  });

  it('the asset rules stay not measured, as before', () => {
    for (const id of ['perf-asset-cache-policy', 'perf-asset-compression']) {
      expect(find(id).status, id).toBe('not-measured');
    }
  });

  it('the ledger rules say the renderer cannot report it', () => {
    for (const id of ['perf-download-weight', 'perf-private-static-cache', 'perf-preconnect-unused']) {
      expect(find(id), id).toMatchObject({ status: 'not-measured', reason: 'unsupported' });
    }
  });

  it('stores no resource summary', () => {
    expect(result.extras?.['resources']).toBeUndefined();
  });
});

describe('a stored crawl scored again by analyze', () => {
  // analyze rebuilds each page from its stored HTML and the values the crawl
  // measured, with no render of its own (src/commands/analyze.ts)
  it('reports the rules that need the render not measured, and the rest keep their fallback', async () => {
    const url = 'https://example.com/stored';
    const context = createAuditContext(
      url,
      { html: PAGE, $: cheerio.load(PAGE), headers: { 'content-type': 'text/html' }, statusCode: 200, responseTime: 120 },
      { lcp: 3400, cls: 0.3 }
    );
    const categories = await new Auditor({ measureCwv: false, categories: ['perf', 'mobile', 'images'] }).auditPages([{ url, context }]);
    const rows = categories.flatMap((c) => c.results);
    const row = (id: string) => rows.find((r) => r.ruleId === id);
    expect(row('perf-lcp-subparts')).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
    expect(row('perf-cls-unsized-image')).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
    expect(row('images-loaded-not-shown')).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
    expect(row('perf-lcp-hints')?.details?.['measured']).toBeUndefined();
    expect(row('mobile-font-size')?.details?.['measured']).toBeUndefined();
  });
});
