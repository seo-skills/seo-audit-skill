/**
 * Every metric is really produced by the rule it names: a renamed `details`
 * field would otherwise drop a number out of every later audit in silence.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Auditor } from '../audit/auditor.js';
import { COLUMN_METRICS, PAGE_METRICS, collectMetrics } from './page-metrics.js';
import { getRuleById } from '../rules/registry.js';
import { closeBrowser, initBrowser } from '../crawler/playwright-fetcher.js';
import { gzipSync } from 'node:zlib';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const font = readFileSync(createRequire(import.meta.url).resolve('@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2'));

let server: http.Server;
let base: string;
const available = await initBrowser().then(() => true, () => false);

beforeAll(async () => {
  const words = 'The quick brown fox jumps over the lazy dog near the river bank. '.repeat(40);
  const page = (n: number) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page ${n} about foxes</title>
    <meta name="description" content="What page ${n} says about foxes and dogs near a river."><meta name="viewport" content="width=device-width">
    <link rel="stylesheet" href="/a.css"><script src="/a.js"></script><script type="application/ld+json">{"@context":"https://schema.org","@type":"WebPage"}</script></head>
    <body><main><h1>Page ${n}</h1><img src="/i.png" width="400" height="300" alt="A fox"><p>${words}</p><a href="/p/1">One</a> <a href="/p/2">Two</a></main></body></html>`;
  server = http.createServer((req, res) => {
    const send = (type: string, body: string | Buffer) => res.writeHead(200, { 'content-type': type, 'cache-control': 'max-age=60' }).end(body);
    if (req.url === '/a.css') return void send('text/css', "@font-face{font-family:F;src:url(/f.woff2)}body{font-family:F}.unused{color:red}");
    if (req.url === '/a.js') return void send('text/javascript', 'function never(){return 1}');
    if (req.url === '/i.png') return void res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=60', 'content-length': PNG.length }).end(PNG);
    if (req.url === '/f.woff2') return void send('font/woff2', font);
    if (/^\/(p\/[12])?$/.test(req.url ?? '')) {
      return void res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'max-age=60', 'content-encoding': 'gzip' }).end(gzipSync(page(Number(req.url!.slice(3) || 0))));
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(async () => {
  await closeBrowser();
  server?.close();
});

const missing = (metrics: Record<string, number>, render: boolean) =>
  PAGE_METRICS.filter((metric) => (metric.render === true) === render && metrics[metric.name] === undefined).map((metric) => metric.name);

describe('page metrics', () => {
  it('have one name each, a rule that exists, and a shape a column or JSON key can take', () => {
    const names = [...PAGE_METRICS, ...COLUMN_METRICS].map((metric) => metric.name);
    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual(['dom_nodes']);
    for (const { name, ruleId } of PAGE_METRICS) {
      expect(name).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(getRuleById(ruleId), ruleId).toBeDefined();
    }
  });

  it('are read whatever the verdict, and only when they are numbers', () => {
    const row = (status: 'pass' | 'fail', details: Record<string, unknown>) => ({ ruleId: 'core-title-length', status, score: 0, message: '', details });
    expect(collectMetrics([row('fail', { length: 90, words: 12 })])).toEqual({ title_length: 90, title_words: 12 });
    expect(collectMetrics([row('pass', { length: '90', words: NaN })])).toEqual({});
  });

  it('are all measured by a crawl, those of a browser aside', async () => {
    const auditor = new Auditor({ perHostDelayMs: 0, delayMs: 0, externalLinks: { enabled: false } });
    const result = await auditor.auditWithCrawl(base, 3, 1);
    const page = auditor.getPageRecords().find((record) => record.url === `${base}p/1`)!;
    // An HTTP server has no certificate; `net/tls.test.ts` reads this one over HTTPS
    expect(missing(page.metrics, false)).toEqual(['cert_days_left']);
    expect(page.metrics).toMatchObject({ title_length: 18, h1_count: 1, external_scripts: 1, json_ld_blocks: 1, cache_max_age_s: 60, similar_pages: 2 });
    const reported = result.pageMetrics!.find((entry) => entry.url === page.url)!;
    expect(result.pageMetrics).toHaveLength(3);
    expect(reported).toMatchObject({ render: 'off', metrics: { ...page.metrics, word_count: page.wordCount, response_ms: page.responseMs } });
    expect(reported.metrics).not.toHaveProperty('lcp_ms');
    expect(missing(page.metrics, true).length).toBe(PAGE_METRICS.filter((metric) => metric.render).length);
  }, 60_000);

  it.skipIf(!available)('are all measured by a rendered audit, with the vitals', async () => {
    const auditor = new Auditor({ measureCwv: true, mobileParity: true, simulateInteraction: true, externalLinks: { enabled: false } });
    await auditor.audit(base);
    const [page] = auditor.getPageRecords();
    expect(missing(page!.metrics, true)).toEqual([]);
    expect(page!.metrics['requests']).toBeGreaterThanOrEqual(5);
    expect(page).toMatchObject({ render: 'done', lcpMs: expect.any(Number), cls: expect.any(Number), fcpMs: expect.any(Number), ttfbMs: expect.any(Number), tbtMs: expect.any(Number) });
  }, 90_000);
});
