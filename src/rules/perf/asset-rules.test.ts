import { describe, it, expect } from 'vitest';
import * as cheerio from 'cheerio';
import { assetCachePolicyRule } from './asset-cache-policy.js';
import { assetCompressionRule } from './asset-compression.js';
import { imageEncodingRule } from './image-encoding.js';
import { minifyJsRule } from './minify-js.js';
import { minifyCssRule } from './minify-css.js';
import { http2Rule } from './http2.js';
import type { AssetInfo, AuditContext } from '../../types.js';

const HTML = '<html><body><p>Fixture</p></body></html>';

function createContext(assets?: AssetInfo[]): AuditContext {
  return {
    url: 'https://example.com/',
    html: HTML,
    $: cheerio.load(HTML),
    headers: {},
    links: [],
    images: [],
    statusCode: 200,
    responseTime: 100,
    cwv: {},
    invalidLinks: [],
    specialLinks: [],
    figures: [],
    inlineSvgs: [],
    pictureElements: [],
    ...(assets && { assets }),
  };
}

function createAsset(overrides: Partial<AssetInfo>): AssetInfo {
  return {
    url: 'https://example.com/app.js',
    resourceType: 'script',
    statusCode: 200,
    headers: {},
    redirectChain: [],
    redirectLoop: false,
    ...overrides,
  };
}

describe('perf-asset-cache-policy', () => {
  it('is not measured when no asset data was collected', async () => {
    const result = await assetCachePolicyRule.run(createContext());
    expect(result.weight).toBe(0);
    expect(result.status).toBe('not-measured');
  });

  it('passes when static assets carry a max-age of at least 30 days', async () => {
    const result = await assetCachePolicyRule.run(
      createContext([
        createAsset({ headers: { 'cache-control': 'public, max-age=31536000' } }),
        createAsset({
          url: 'https://example.com/logo.png',
          resourceType: 'image',
          headers: { 'cache-control': 'public, max-age=2592000, immutable' },
        }),
      ])
    );
    expect(result.status).toBe('pass');
  });

  it('warns on a lifetime of a day, which the old 1-hour bar passed', async () => {
    const result = await assetCachePolicyRule.run(
      createContext([createAsset({ headers: { 'cache-control': 'public, max-age=86400' } })])
    );
    expect(result.status).toBe('warn');
    expect(result.message).toContain('less than 30 days');
    expect(result.message).toContain('max-age=86400s');
  });

  it('does not judge files that opt out of long caching', async () => {
    for (const cacheControl of ['no-cache', 'no-store', 'max-age=0, must-revalidate', 'private, max-age=60']) {
      const result = await assetCachePolicyRule.run(
        createContext([createAsset({ headers: { 'cache-control': cacheControl } })])
      );
      expect(result.status, cacheControl).toBe('pass');
      expect(result.details?.optedOutCount).toBe(1);
    }
  });

  it('judges a file named by a content hash that is checked with the server on every use', async () => {
    const hashed = 'https://example.com/assets/Brand-Bbl3T5xM.js';
    for (const cacheControl of ['public, max-age=0, must-revalidate', 'no-cache']) {
      const result = await assetCachePolicyRule.run(
        createContext([
          createAsset({ url: hashed, headers: { 'cache-control': cacheControl, etag: '"abc"' } }),
          createAsset({ headers: { 'cache-control': cacheControl } }),
        ])
      );
      expect(result.status, cacheControl).toBe('warn');
      expect(result.details).toMatchObject({ uncachedCount: 1, optedOutCount: 1, hashedRevalidatedCount: 1, offenders: [hashed] });
      expect(result.message).toContain('1 of 1 static asset ');
      expect(result.message).toContain('1 of them has a content hash in the name');
      expect(result.message).toContain('max-age=31536000, immutable');
      expect(result.message).toContain('; 1 sent with no-cache');
    }
  });

  it('leaves a hashed file alone when it is private, not stored, or already kept long', async () => {
    const url = 'https://example.com/assets/Brand-Bbl3T5xM.js';
    for (const [cacheControl, optedOutCount] of [
      ['private, max-age=0, must-revalidate', 1],
      ['no-store, no-cache, must-revalidate', 1],
      ['public, max-age=31536000, must-revalidate', 0],
    ] as const) {
      const result = await assetCachePolicyRule.run(createContext([createAsset({ url, headers: { 'cache-control': cacheControl } })]));
      expect(result.status, cacheControl).toBe('pass');
      expect(result.details?.optedOutCount, cacheControl).toBe(optedOutCount);
      expect(result.details).not.toHaveProperty('hashedRevalidatedCount');
    }
  });

  it('judges audio and video files too', async () => {
    const result = await assetCachePolicyRule.run(
      createContext([createAsset({ url: 'https://example.com/intro.mp4', resourceType: 'media', headers: {} })])
    );
    expect(result.status).toBe('warn');
    expect(result.message).toContain('intro.mp4');
  });

  it('warns when a static asset has no cache-control header', async () => {
    const result = await assetCachePolicyRule.run(
      createContext([createAsset({ headers: {} })])
    );
    expect(result.status).toBe('warn');
    expect(result.message).toContain('no cache lifetime');
    expect(result.details?.uncachedCount).toBe(1);
  });

  it('warns when max-age is a few minutes', async () => {
    const result = await assetCachePolicyRule.run(
      createContext([createAsset({ headers: { 'cache-control': 'public, max-age=300' } })])
    );
    expect(result.status).toBe('warn');
    expect(result.message).toContain('max-age=300s');
  });

  it('passes when no static assets were observed', async () => {
    const result = await assetCachePolicyRule.run(
      createContext([createAsset({ resourceType: 'xhr', headers: {} })])
    );
    expect(result.status).toBe('pass');
  });
});

describe('perf-asset-compression', () => {
  it('is not measured when no asset data was collected', async () => {
    const result = await assetCompressionRule.run(createContext());
    expect(result.weight).toBe(0);
    expect(result.status).toBe('not-measured');
  });

  it('passes when text assets are served compressed', async () => {
    const result = await assetCompressionRule.run(
      createContext([
        createAsset({
          headers: { 'content-length': '60000', 'content-encoding': 'gzip' },
        }),
        createAsset({
          url: 'https://example.com/app.css',
          resourceType: 'stylesheet',
          headers: { 'content-length': '30000', 'content-encoding': 'br' },
        }),
      ])
    );
    expect(result.status).toBe('pass');
  });

  it('passes when uncompressed text assets are below 2KB', async () => {
    const result = await assetCompressionRule.run(
      createContext([createAsset({ headers: { 'content-length': '900' } })])
    );
    expect(result.status).toBe('pass');
  });

  it('warns on large text assets served without compression', async () => {
    const result = await assetCompressionRule.run(
      createContext([
        createAsset({
          headers: { 'content-length': '150000', 'content-type': 'text/javascript' },
        }),
      ])
    );
    expect(result.status).toBe('warn');
    expect(result.message).toContain('without compression');
    expect(result.details?.uncompressedCount).toBe(1);
  });

  it('ignores binary assets such as images', async () => {
    const result = await assetCompressionRule.run(
      createContext([
        createAsset({
          url: 'https://example.com/photo.jpg',
          resourceType: 'image',
          headers: { 'content-length': '500000', 'content-type': 'image/jpeg' },
        }),
      ])
    );
    expect(result.status).toBe('pass');
  });
});

describe('perf-image-encoding', () => {
  it('is not measured when no asset data was collected', async () => {
    const result = await imageEncodingRule.run(createContext());
    expect(result.weight).toBe(0);
    expect(result.status).toBe('not-measured');
  });

  it('passes for reasonably sized modern images', async () => {
    const result = await imageEncodingRule.run(
      createContext([
        createAsset({
          url: 'https://example.com/hero.webp',
          resourceType: 'image',
          headers: { 'content-length': '40000', 'content-type': 'image/webp' },
        }),
      ])
    );
    expect(result.status).toBe('pass');
  });

  it('warns on images transferred over 100KB', async () => {
    const result = await imageEncodingRule.run(
      createContext([
        createAsset({
          url: 'https://example.com/hero.jpg',
          resourceType: 'image',
          headers: { 'content-length': '250000', 'content-type': 'image/jpeg' },
        }),
      ])
    );
    expect(result.status).toBe('warn');
    expect(result.message).toContain('100KB');
    expect(result.details?.oversizedCount).toBe(1);
  });

  it('fails on legacy formats detected via content-type', async () => {
    const result = await imageEncodingRule.run(
      createContext([
        createAsset({
          url: 'https://example.com/picture',
          resourceType: 'image',
          headers: { 'content-length': '9000', 'content-type': 'image/bmp' },
        }),
      ])
    );
    expect(result.status).toBe('fail');
    expect(result.message).toContain('BMP/TIFF');
  });

  it('fails on legacy formats detected via file extension', async () => {
    const result = await imageEncodingRule.run(
      createContext([
        createAsset({
          url: 'https://example.com/scan.tiff?x=1',
          resourceType: 'image',
          headers: { 'content-length': '9000', 'content-type': 'image/octet-stream' },
        }),
      ])
    );
    expect(result.status).toBe('fail');
  });

  it('passes when no images were observed', async () => {
    const result = await imageEncodingRule.run(createContext([createAsset({ headers: {} })]));
    expect(result.status).toBe('pass');
  });
});

describe('perf-minify-js external asset extension', () => {
  it('behaves exactly as before when no asset data was collected', async () => {
    const result = await minifyJsRule.run(createContext());
    expect(result.status).toBe('pass');
    expect(result.message).toBe('No inline JavaScript found');
    expect(result.details?.externalSuspects).toBeUndefined();
  });

  it('ignores large external scripts served from a .min. URL', async () => {
    const result = await minifyJsRule.run(
      createContext([
        createAsset({
          url: 'https://example.com/app.min.js',
          headers: { 'content-length': '200000' },
        }),
      ])
    );
    expect(result.status).toBe('pass');
  });

  it('warns on large external scripts without a .min. marker', async () => {
    const result = await minifyJsRule.run(
      createContext([
        createAsset({
          url: 'https://example.com/bundle.js',
          headers: { 'content-length': '200000' },
        }),
      ])
    );
    expect(result.status).toBe('warn');
    expect(result.message).toContain('heuristic');
    expect(result.message).toContain('bundle.js');
    expect(result.details?.externalSuspects).toEqual(['https://example.com/bundle.js']);
  });

  it('ignores small external scripts even without a .min. marker', async () => {
    const result = await minifyJsRule.run(
      createContext([
        createAsset({
          url: 'https://example.com/tiny.js',
          headers: { 'content-length': '800' },
        }),
      ])
    );
    expect(result.status).toBe('pass');
  });
});

describe('perf-minify-css external asset extension', () => {
  it('behaves exactly as before when no asset data was collected', async () => {
    const result = await minifyCssRule.run(createContext());
    expect(result.status).toBe('pass');
    expect(result.message).toBe('No inline CSS found');
    expect(result.details?.externalSuspects).toBeUndefined();
  });

  it('warns on large external stylesheets without a .min. marker', async () => {
    const result = await minifyCssRule.run(
      createContext([
        createAsset({
          url: 'https://example.com/styles.css',
          resourceType: 'stylesheet',
          headers: { 'content-length': '80000' },
        }),
      ])
    );
    expect(result.status).toBe('warn');
    expect(result.message).toContain('stylesheet');
    expect(result.message).toContain('styles.css');
  });

  it('ignores minified-looking external stylesheets', async () => {
    const result = await minifyCssRule.run(
      createContext([
        createAsset({
          url: 'https://example.com/styles.min.css',
          resourceType: 'stylesheet',
          headers: { 'content-length': '80000' },
        }),
      ])
    );
    expect(result.status).toBe('pass');
  });
});

describe('without a render', () => {
  it('perf-http2 takes no reading: the run did not ask for one', async () => {
    const result = await http2Rule.run(createContext());
    expect(result).toMatchObject({ status: 'not-measured', reason: 'not-requested', message: 'This run did not render; add --render' });
    expect(http2Rule.renderOptional).toBe(true);
  });

  it('perf-http2 reads alt-svc as before when the page was rendered', async () => {
    const context = { ...createContext(), renderedHtml: HTML };
    expect((await http2Rule.run(context)).status).toBe('warn');
    expect((await http2Rule.run({ ...context, headers: { 'alt-svc': 'h3=":443"' } })).status).toBe('pass');
  });

  it.each([
    ['perf-minify-css', minifyCssRule],
    ['perf-minify-js', minifyJsRule],
  ])('%s keeps its inline verdict and says external files were not measured', async (_id, rule) => {
    const result = await rule.run(createContext());
    expect(result.status).toBe('pass');
    // Neutral on why: the run may not have asked for a render, or the render failed
    expect(result.details?.externalNotMeasured).toMatch(/not measured: they are read from a browser render, and this page was not rendered$/);
  });

  it.each([
    ['perf-minify-css', minifyCssRule],
    ['perf-minify-js', minifyJsRule],
  ])('%s does not ask a render that reports no files (the desktop app) to render', async (_id, rule) => {
    const result = await rule.run({ ...createContext(), renderedHtml: HTML });
    expect(result.status).toBe('pass');
    expect(result.details?.externalNotMeasured).toMatch(/did not record the files the page loads: not available in the desktop app's renderer$/);
  });
});
