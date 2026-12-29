/** What a page's downloads and markup say when one file is asked for, or named, more than once, or is not the site's */
import { describe, expect, it } from 'vitest';
import { resourceFlags } from '../../site/resources.js';
import { createTestContext } from '../../testing/test-context.js';
import type { AssetInfo, AuditContext } from '../../types.js';
import { assetCompressionRule } from './asset-compression.js';
import { fontLoadingRule } from './font-loading.js';
import { preconnectRule } from './preconnect.js';
import { videoForAnimationsRule } from './video-for-animations.js';

const asset = (url: string, more: Partial<AssetInfo> = {}): AssetInfo => ({ url, resourceType: 'script', statusCode: 200, headers: {}, redirectChain: [], redirectLoop: false, ...more });

describe('perf-asset-compression', () => {
  const run = (...assets: AssetInfo[]) => assetCompressionRule.run(createTestContext('', { assets }));
  const APP = 'https://example.com/app.js';

  it('takes a body smaller on the wire than decoded for compressed, without the header', async () => {
    const small = asset(APP, { transferBytes: 220_000, decodedBytes: 750_000 });
    expect((await run(small)).status).toBe('pass');
    expect(resourceFlags(small, { url: APP })).not.toContain('uncompressed');
    expect((await run(asset(APP, { transferBytes: 750_300, decodedBytes: 750_000 }))).status).toBe('warn');
  });

  it.each([
    ['nothing', 0],
    ['the headers of a 304', 158],
  ])('goes by the header alone for a cached file that received %s', async (_what, transferBytes) => {
    expect((await run(asset(APP, { transferBytes, decodedBytes: 750_000 }))).status).toBe('warn');
    expect((await run(asset(APP, { transferBytes, decodedBytes: 750_000, headers: { 'content-encoding': 'br' } }))).status).toBe('pass');
  });

  it('counts an address once', async () => {
    const one = asset(APP, { decodedBytes: 9000 });
    const { message, details } = await run(one, { ...one }, { ...one });
    expect(message).toBe(`1 text asset served without compression: ${APP} (9000 bytes)`);
    expect(details).toMatchObject({ uncompressedCount: 1, uncompressed: [APP] });
  });

  it("says which are another domain's", async () => {
    const other = asset('https://api.test/list', { decodedBytes: 8000 });
    const mixed = await run(asset(APP, { decodedBytes: 9000 }), other);
    expect(mixed.message).toContain('; 1 of them comes from another domain');
    expect(mixed.details).not.toHaveProperty('recommendation');
    const alone = await run(other);
    expect(alone).toMatchObject({ status: 'warn', details: { otherDomainCount: 1, recommendation: expect.stringContaining('other domain') } });
    expect((await run(asset('https://cdn.example.com/a.js', { decodedBytes: 9000 }))).message).not.toContain('another domain');
  });

  it("leaves out the browser's own files", async () => {
    const viewer = asset('chrome-extension://abc/pdf_viewer.js', { headers: { 'content-length': '300000' } });
    expect((await run(viewer)).status).toBe('pass');
    expect(resourceFlags(viewer, { url: APP })).not.toContain('uncompressed');
  });
});

describe('perf-video-for-animations', () => {
  it('counts a GIF named in several places once', async () => {
    const images = ['/a.gif', '/a.gif', '/a.gif', '/b.gif'].map((src) => ({ src, alt: '', hasAlt: true })) as unknown as AuditContext['images'];
    const { message, details } = await videoForAnimationsRule.run(createTestContext('', { images }));
    expect(message).toMatch(/^Found 2 GIF images, named in 4 places of the HTML;/);
    expect(details).toMatchObject({ gifCount: 2, gifPlaces: 4, gifUrls: ['/a.gif', '/b.gif'] });
    expect((await videoForAnimationsRule.run(createTestContext('', { images: images.slice(3) }))).message).toMatch(/^Found 1 GIF image;/);
  });
});

describe('perf-font-loading with too many fonts', () => {
  const faces = (display: string) => `<style>${Array.from({ length: 9 }, (_, i) => `@font-face{font-family:F${i};src:url(/f${i}.woff2)${display}}`).join('')}</style>`;
  const preload = '<link rel="preload" as="font" href="/f0.woff2">';

  it('advises on the number when display and preload are in place', async () => {
    const assets = [asset('https://example.com/f0.woff2', { resourceType: 'font' })];
    const { status, details } = await fontLoadingRule.run(createTestContext(preload + faces(';font-display:optional'), { assets }));
    expect(status).toBe('warn');
    expect(details).toMatchObject({ downloadedFontFiles: 1, recommendation: expect.stringContaining('Remove the @font-face rules') });
  });

  it('leaves the general advice where one of them is missing', async () => {
    for (const html of [preload + faces(''), faces(';font-display:swap')]) {
      expect((await fontLoadingRule.run(createTestContext(html))).details).not.toHaveProperty('recommendation');
    }
  });
});

describe('perf-preconnect and images', () => {
  const run = async (body: string) => (await preconnectRule.run(createTestContext(`<body>${body}</body>`))).status;
  const icon = '<img src="https://fonts.gstatic.com/s/i/24px.svg" width="24" height="24">';
  const photo = '<img src="https://cdn.jsdelivr.net/gh/a/hero.jpg" width="1200" height="600">';

  it('asks no hint for an icon, or for an image far down', async () => {
    expect(await run(icon)).toBe('pass');
    expect(await run(`<p>${'word '.repeat(2000)}</p>${icon}`)).toBe('pass');
    expect(await run(`<p>${'word '.repeat(2000)}</p>${photo}`)).toBe('pass');
    expect(await run(`<footer>${photo}</footer>`)).toBe('pass');
  });

  it('still asks one for the main image', async () => {
    expect(await run(`<h1>Title</h1>${photo}`)).toBe('warn');
  });
});
