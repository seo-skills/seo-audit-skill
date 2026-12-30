/**
 * What the page or the response already says: a font inside the CSS, the size
 * in `Content-Length`, the file behind a lazy loader's placeholder.
 */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { fontLoadingRule } from './font-loading.js';
import { lazyHeroInHtml } from './lazy-hero.js';
import { pageWeightRule } from './page-weight.js';

describe('perf-font-loading and embedded fonts', () => {
  const DATA = 'url("data:font/woff2;base64,d09GMgABAAAAAA==")';
  const run = (css: string, head = '') => fontLoadingRule.run(createTestContext(`${head}<style>${css}</style>`));

  it('asks no font-display of a font that is in the CSS itself', async () => {
    const result = await run(`@font-face{font-family:stars;src:${DATA} format("woff2")}`);
    expect(result).toMatchObject({ status: 'pass', details: { embeddedFontFaces: 1, fontFacesWithoutDisplay: 0 } });
    expect(result.message).toBe('The 1 font declared is embedded in the CSS, so no text waits for a font file');
  });

  it('does not say that the HTML declares no fonts when stylesheets were not read', async () => {
    const result = await run(`@font-face{font-family:stars;src:${DATA}}`, '<link rel="stylesheet" href="/a.css">');
    expect(result).toMatchObject({ status: 'not-measured', message: expect.stringContaining('only 1 font embedded in its CSS') });
  });

  it.each([
    ['a file beside the embedded one', `@font-face{font-family:stars;src:${DATA},url(/fonts/stars.ttf)}`],
    ['a file in another face', `@font-face{font-family:stars;src:${DATA}}@font-face{font-family:text;src:url(/fonts/text.woff2)}`],
  ])('still asks it of %s', async (_, css) => {
    const result = await run(css, '<link rel="preload" as="font" href="/fonts/x.woff2">');
    expect(result).toMatchObject({ status: 'warn', message: expect.stringContaining('1 @font-face rule missing font-display') });
  });
});

describe('perf-page-weight and Content-Length', () => {
  // Hex digits compress to about half: over 100 KB by the estimate
  const html = `<p>${randomBytes(110_000).toString('hex')}</p>`;
  const run = (headers: Record<string, string>) => pageWeightRule.run(createTestContext(html, { headers }));

  it.each(['br', 'gzip', 'zstd'])('takes the size a response sent as %s gives', async (encoding) => {
    const result = await run({ 'content-encoding': encoding, 'content-length': '90000' });
    expect(result).toMatchObject({ status: 'pass', details: { transferBytes: 90_000, transferMeasured: true, transferMethod: 'content-length' } });
    expect(result.message).not.toContain('estimated');
  });

  it.each([
    ['no compression', { 'content-length': '90000' }],
    ['no length', { 'content-encoding': 'br' }],
    ['a length of nothing', { 'content-encoding': 'br', 'content-length': '0' }],
    ['the uncompressed length', { 'content-encoding': 'br', 'content-length': '900000' }],
  ] as Array<[string, Record<string, string>]>)('estimates with %s', async (_, headers) => {
    expect(await run(headers)).toMatchObject({ status: 'warn', details: { transferMeasured: false } });
  });
});

describe('perf-lazy-above-fold', () => {
  it('names the image, not the placeholder a lazy loader shows first', () => {
    const page = (src: string) => createTestContext(`<body><h1>Lamps</h1><img loading="lazy" width="1200" height="600" ${src}></body>`);
    expect(lazyHeroInHtml(page('src="/img/lazy_load.gif" data-src="/img/lamp.jpg"'))?.src).toBe('/img/lamp.jpg');
    expect(lazyHeroInHtml(page('src="/img/lamp.jpg"'))?.src).toBe('/img/lamp.jpg');
  });
});
