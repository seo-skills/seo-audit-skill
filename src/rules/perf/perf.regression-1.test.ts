// Regression: perf rules charged pages for scripts a modern browser never
// runs, and for images that a guess took for the LCP element
import * as cheerio from 'cheerio';
import { describe, it, expect } from 'vitest';
import { createAuditContext } from '../../crawler/fetcher.js';
import { renderBlockingRule } from './render-blocking.js';
import { legacyJavascriptRule } from './legacy-javascript.js';
import { lcpHintsRule } from './lcp-hints.js';
import { lazyAboveFoldRule } from './lazy-above-fold.js';

const page = (head: string, body = '<p>Text</p>') => {
  const html = `<html><head>${head}</head><body>${body}</body></html>`;
  return createAuditContext('https://example.com/', {
    html,
    $: cheerio.load(html),
    headers: {},
    statusCode: 200,
    responseTime: 100,
  });
};

const POLYFILL = '<script src="/chunks/polyfills-1a2b.js" nomodule=""></script>';

describe('scripts marked nomodule', () => {
  it('do not block rendering', async () => {
    expect((await renderBlockingRule.run(page(POLYFILL))).status).toBe('pass');
    expect((await renderBlockingRule.run(page('<script src="/app.js"></script>'))).status).toBe('warn');
  });

  it('are not legacy JavaScript sent to modern browsers', async () => {
    expect((await legacyJavascriptRule.run(page(POLYFILL))).status).toBe('pass');
    expect((await legacyJavascriptRule.run(page(POLYFILL.replace(' nomodule=""', '')))).status).toBe('warn');
  });
});

describe('data blocks', () => {
  it('are not large inline scripts', async () => {
    const json = `{"@type":"Thing","text":"${'x'.repeat(20_000)}"}`;
    expect((await renderBlockingRule.run(page(`<script type="application/ld+json">${json}</script>`))).status).toBe('pass');
    expect((await renderBlockingRule.run(page(`<script>var a = "${'x'.repeat(20_000)}"</script>`))).status).toBe('warn');
  });
});

describe('the LCP element without a render', () => {
  const LOGO = '<header><img src="/logo.svg" width="24" height="24" loading="lazy"></header><h1>Title</h1>';

  it('is not guessed from the first image', async () => {
    expect(await lcpHintsRule.run(page('', LOGO))).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
    expect(await lazyAboveFoldRule.run(page('', LOGO))).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
  });

  it('passes a page with no image, and first images that are not lazy', async () => {
    expect((await lcpHintsRule.run(page(''))).status).toBe('pass');
    expect((await lazyAboveFoldRule.run(page('', '<img src="/a.jpg"><img src="/b.jpg">'))).status).toBe('pass');
  });

  it('fails an image that is both lazy and high priority, once', async () => {
    const body = '<img src="/hero.jpg" fetchpriority="high" loading="lazy">';
    expect((await lazyAboveFoldRule.run(page('', body))).status).toBe('fail');
    expect((await lcpHintsRule.run(page('', body))).status).toBe('not-measured');
  });
});
