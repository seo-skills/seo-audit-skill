import { describe, it, expect } from 'vitest';
import * as cheerio from 'cheerio';
import type { AssetInfo, AuditContext } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { duplicateJsRule } from './duplicate-js.js';
import { fontLoadingRule } from './font-loading.js';
import { lazyAboveFoldRule } from './lazy-above-fold.js';
import { imageEncodingRule } from './image-encoding.js';
import { assetCachePolicyRule } from './asset-cache-policy.js';
import { assetCompressionRule } from './asset-compression.js';
import { preconnectRule } from './preconnect.js';
import { renderBlockingRule } from './render-blocking.js';
import { domSizeRule } from './dom-size.js';
import { cssFileSizeRule } from './css-file-size.js';
import { videoForAnimationsRule } from './video-for-animations.js';
import { unusedCssRule, unusedJsRule } from './unused-code.js';

const asset = (url: string, resourceType: string, extra: Partial<AssetInfo> = {}): AssetInfo => ({
  url, resourceType, statusCode: 200, headers: {}, redirectChain: [], redirectLoop: false, ...extra,
});

describe('perf-duplicate-js', () => {
  const run = (...srcs: string[]) => duplicateJsRule.run(createTestContext(srcs.map((src) => `<script src="${src}"></script>`).join('')));

  it('does not take plugins and companions for a second copy', async () => {
    for (const srcs of [
      ['/js/min/jquery-3.5.1.min.js', '/assets/js/jquery-blockui/jquery.blockUI.min.js', '/gravityforms/js/jquery.json.min.js?ver=3.3.0'],
      ['/jquery/jquery.min.js@ver=3.7.1', '/jquery/jquery-migrate.min.js@ver=3.4.1', '/lib/jquery-front-scripts.min.js@ver=3.5.24', '/zoom/jquery.zoom.min.js', '/jquery/jquery.ui.touch-punch.js@ver=0.2.2'],
      ['/vue.global.prod.js', '/vue-router.min.js'],
      ['/moment.min.js', '/moment-timezone.min.js'],
      ['/angular.min.js', '/angular-route.min.js'],
    ]) {
      expect((await run(...srcs)).status).toBe('pass');
    }
  });

  it('still finds two copies of the library itself', async () => {
    for (const srcs of [
      ['/js/jquery-3.5.1.min.js', 'https://code.jquery.com/jquery-1.12.4.slim.min.js', '/js/jquery-migrate.min.js'],
      ['/wp-includes/js/jquery/jquery.min.js@ver=3.7.1', '/theme/jquery.js'],
      ['/react.production.min.js', 'https://unpkg.com/react@18/umd/react.development.js'],
      ['/vue.global.prod.js', '/vue-3.4.0.a1b2c3d4.js'],
    ]) {
      expect((await run(...srcs)).status).toBe('warn');
    }
  });
});

describe('perf-font-loading', () => {
  const text = '<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500&display=swap" rel="stylesheet">';
  const icons = '<link href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@24,400,0,0" rel="stylesheet">';

  it('asks no display value of an icon font', async () => {
    expect((await fontLoadingRule.run(createTestContext(text + icons))).status).toBe('pass');
    expect((await fontLoadingRule.run(createTestContext(icons))).status).toBe('pass');
  });

  it('still asks one of a text font, also when it shares the URL with icons', async () => {
    for (const href of ['css?family=Roboto:400,700&ver=2.14.4', 'css2?family=Material+Icons&family=Roboto']) {
      const result = await fontLoadingRule.run(createTestContext(`<link rel="stylesheet" href="https://fonts.googleapis.com/${href}">`));
      expect(result.status).toBe('warn');
    }
  });

  const css = '<link rel="stylesheet" href="/static/bootstrap.min.css">';

  it('does not say a page has no fonts when its stylesheets were not read', async () => {
    expect(await fontLoadingRule.run(createTestContext(css))).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
    const loaded = createTestContext(css, { assets: [asset('https://example.com/noto-ikea-400.woff2', 'font')] });
    expect(await fontLoadingRule.run(loaded)).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    expect((await fontLoadingRule.run(createTestContext(css, { assets: [asset('https://example.com/a.css', 'stylesheet')] }))).status).toBe('pass');
    expect((await fontLoadingRule.run(createTestContext('<p>No stylesheet</p>'))).status).toBe('pass');
  });

  it('finds a Google Fonts stylesheet another one imports without a display value', async () => {
    const imported = (query: string) =>
      fontLoadingRule.run(createTestContext(css, { assets: [asset(`https://fonts.googleapis.com/css?family=Raleway:400,700${query}`, 'stylesheet')] }));
    expect(await imported('')).toMatchObject({ status: 'warn' });
    expect((await imported('&display=swap')).status).toBe('pass');
  });
});

describe('perf-lazy-above-fold with measured positions', () => {
  const src = 'https://example.com/uploads/circle-layers.webp';
  const run = (top: number | null) => {
    const images = [{ src, alt: '', hasAlt: true, isLazyLoaded: true }] as unknown as AuditContext['images'];
    const sizing = { images: top === null ? [] : [{ src, naturalWidth: 400, naturalHeight: 200, width: 400, height: 200, top }], screenHeight: 800 };
    return lazyAboveFoldRule.run(
      createTestContext(`<h1>Memberships</h1><footer><img loading="lazy" src="${src}"></footer>`, {
        images,
        cwv: { lcp: 700, lcpElement: 'header>h1', lcpNode: { tag: 'h1' } } as AuditContext['cwv'],
        probes: { imageSizing: sizing },
      })
    );
  };

  it('passes lazy images in the footer, loaded or not', async () => {
    expect((await run(4200)).status).toBe('pass');
    expect((await run(null)).status).toBe('pass');
  });

  it('still warns of one on the first screen', async () => {
    expect((await run(300)).status).toBe('warn');
  });

  it('counts the lazy images on the first screen, not those further down', async () => {
    const files = ['/hero.jpg', '/a.jpg', '/b.jpg'].map((path) => `https://example.com${path}`);
    const result = await lazyAboveFoldRule.run(
      createTestContext('', {
        images: files.map((file) => ({ src: file, alt: '', hasAlt: true, isLazyLoaded: true })) as unknown as AuditContext['images'],
        cwv: { lcp: 700, lcpElement: 'h1', lcpNode: { tag: 'h1' } } as AuditContext['cwv'],
        probes: { imageSizing: { screenHeight: 940, images: [418, 1122, 2715].map((top, i) => ({ src: files[i], naturalWidth: 400, naturalHeight: 400, width: 400, height: 400, top })) } },
      })
    );
    expect(result.message).toContain('1 of the first 3 images has loading="lazy" and is drawn on the first screen');
    expect(result.details).toMatchObject({ lazyAboveFoldCount: 1, lazyImages: [files[0]] });
  });
});

describe('perf-image-encoding', () => {
  const run = (...assets: AssetInfo[]) => imageEncodingRule.run(createTestContext('', { assets }));

  it('takes the bytes the browser counted when no content-length was sent', async () => {
    expect((await run(asset('https://a.example/x.jpg', 'image', { transferBytes: 20_000 }))).status).toBe('pass');
    expect((await run(asset('https://a.example/x.jpg', 'image', { transferBytes: 300_000 }))).status).toBe('warn');
    expect((await run(asset('https://a.example/x.jpg', 'image'))).status).toBe('not-measured');
  });

  it('counts an image the page asked for twice once', async () => {
    const twice = asset('https://i.example/maxresdefault.jpg', 'image', { headers: { 'content-length': '240000' } });
    const result = await run(twice, { ...twice });
    expect(result.message).toMatch(/^1 image transferred over 100KB/);
  });

  it('does not call a PNG an efficient format', async () => {
    const result = await run(asset('https://a.example/001-350x350.png', 'image', { headers: { 'content-length': '90000' } }));
    expect(result.message).toBe('The 1 image is under 100KB, and none is a BMP or TIFF');
  });
});

describe('files that never came from a server', () => {
  const blob = asset('blob:https://scrapeme.live/38dd45ee-0200-4669-843f-6dbbd7956e7d', 'script', { decodedBytes: 9000 });

  it('have no cache lifetime and no compression to judge', async () => {
    const cached = asset('https://scrapeme.live/a.js', 'script', { headers: { 'cache-control': 'max-age=31536000', 'content-encoding': 'gzip' } });
    const context = createTestContext('', { assets: [blob, cached] });
    expect((await assetCachePolicyRule.run(context)).status).toBe('pass');
    expect((await assetCompressionRule.run(context)).status).toBe('pass');
  });

  it('do not hide a real file beside them', async () => {
    const context = createTestContext('', { assets: [blob, asset('https://scrapeme.live/a.js', 'script', { decodedBytes: 9000 })] });
    const result = await assetCachePolicyRule.run(context);
    expect(result.status).toBe('warn');
    expect(result.message).not.toContain('blob:');
    expect((await assetCompressionRule.run(context)).message).toMatch(/^1 text asset served/);
  });
});

describe('perf-preconnect', () => {
  const run = (html: string) => preconnectRule.run(createTestContext(`<head>${html}</head>`));
  const fonts = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Figtree&display=swap">';

  it('reads hints without a scheme, and images that are data: URLs', async () => {
    const result = await run(`<link rel="preconnect" href="//fonts.googleapis.com">${fonts}<img src="data:image/gif;base64,R0lGOD">`);
    expect(result).toMatchObject({ status: 'pass', details: { preconnects: ['https://fonts.googleapis.com'], thirdPartyOrigins: ['https://fonts.googleapis.com'] } });
  });

  it('still reports a missing hint beside them', async () => {
    const result = await run(`<link rel="preconnect" href="//securepubads.g.doubleclick.net">${fonts}`);
    expect(result.status).toBe('warn');
  });

  it('counts an origin once, and does not call a dns-prefetch a preconnect', async () => {
    const both = await run(
      `<link rel="preconnect" href="https://static.codepen.io"><link rel="dns-prefetch" href="https://static.codepen.io"><link rel="dns-prefetch" href="//fonts.googleapis.com">${fonts}`
    );
    expect(both.message).toBe('Preconnect hints configured (1 origin); 1 more with dns-prefetch only');
    const dns = await run(`<link rel="dns-prefetch" href="https://fonts.googleapis.com/">${fonts}`);
    expect(dns.message).toContain('no preconnect');
  });
});

describe('perf-render-blocking', () => {
  it('names a plain script in the body instead of calling the scripts optimized', async () => {
    const result = await renderBlockingRule.run(createTestContext('<head></head><body><h1>Q</h1><script src="/static/jquery.js"></script><p>x</p></body>'));
    expect(result.status).toBe('pass');
    expect(result.message).toContain('1 script in <body> without async/defer');
  });
});

describe('perf-dom-size', () => {
  const nodes = (count: number) => `<body>${'<p>x</p>'.repeat(count)}</body>`;

  it('counts the rendered DOM when there is one', async () => {
    const dom = `<body>${`<div>${'<p>x</p>'.repeat(50)}</div>`.repeat(40)}</body>`;
    const result = await domSizeRule.run(createTestContext(nodes(10), { renderedHtml: dom, rendered$: cheerio.load(dom) }));
    expect(result).toMatchObject({ status: 'fail', details: { totalNodes: 10, rendered: { totalNodes: 2040 } } });
    expect(result.message).toContain('2,040 DOM nodes');
  });

  it('counts the HTML without one', async () => {
    expect(await domSizeRule.run(createTestContext(nodes(10)))).toMatchObject({ status: 'pass', details: { totalNodes: 10 } });
  });
});

describe('unused code', () => {
  it('says the size is the uncompressed one', async () => {
    const file = { url: 'https://example.com/a', totalBytes: 900_000, unusedBytes: 600_000 };
    const context = createTestContext('', { coverage: { js: [file], css: [file] } });
    expect((await unusedJsRule.run(context)).message).toBe('586 KiB of JavaScript (uncompressed) loaded but never run during page load');
    expect((await unusedCssRule.run(context)).message).toBe('586 KiB of CSS (uncompressed) loaded that no element used during page load');
  });
});

describe('perf-css-file-size', () => {
  it('counts a stylesheet linked more than once as one file', async () => {
    const link = (href: string) => `<link rel="stylesheet" href="${href}">`;
    const same = await cssFileSizeRule.run(createTestContext(['a.css', 'embed.css', 'embed.css', './embed.css'].map(link).join('')));
    expect(same.status).toBe('pass');
    expect(same.details?.externalCssCount).toBe(2);
    const versions = await cssFileSizeRule.run(createTestContext(['a.css?v=1', 'a.css?v=2', 'b.css', 'c.css'].map(link).join('')));
    expect(versions.status).toBe('warn');
  });
});

describe('perf-video-for-animations', () => {
  it('does not call a GIF animated that it did not read', async () => {
    const result = await videoForAnimationsRule.run(createTestContext('<img style="background:url(/flags/india-flag.gif)" alt="India">'));
    expect(result.status).toBe('warn');
    expect(result.message).toContain('whether a GIF is animated was not checked');
  });
});

describe('perf-font-loading beside stylesheets it did not read', () => {
  const google = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans&display=swap">';

  it('says how many it did not read without a render', async () => {
    const result = await fontLoadingRule.run(createTestContext(`${google}${'<link rel="stylesheet" href="/main.css">'.repeat(2)}`));
    expect(result.status).toBe('pass');
    expect(result.message).toContain('1 other external stylesheet was not read');
    expect((await fontLoadingRule.run(createTestContext(google))).message).toContain('Font loading is optimized');
  });
});
