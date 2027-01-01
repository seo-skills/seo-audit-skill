import { describe, it, expect } from 'vitest';
import type { AssetInfo, AuditContext } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { IMAGE_SIZING_PROBE } from '../../render/image-sizing.js';
import { resourceFlags, tagServerOrigins } from '../../site/resources.js';
import { fontLoadingRule } from './font-loading.js';
import { preconnectRule } from './preconnect.js';
import { minifyJsRule } from './minify-js.js';
import { minifyCssRule } from './minify-css.js';
import { lazyAboveFoldRule } from './lazy-above-fold.js';
import { lazyHeroInHtml } from './lazy-hero.js';
import { domSizeRule } from './dom-size.js';
import { pageWeightRule } from './page-weight.js';
import { privateStaticCacheRule } from './private-static-cache.js';

describe('perf-font-loading counts one file per face', () => {
  const face = (name: string, display = '') =>
    `@font-face{font-family:Elena;src:url(/fonts/${name}-subset-v2.woff2)format("woff2"),url(/fonts/${name}.woff)format("woff")${display}}`;
  const preload = (name: string) => `<link rel="preload" href="/fonts/${name}-subset-v2.woff2" as="font" type="font/woff2" crossorigin>`;
  const names = (n: number) => Array.from({ length: n }, (_, i) => `Elena${i}`);

  it('leaves out fallback formats and the preload of a face', async () => {
    const result = await fontLoadingRule.run(createTestContext(`${preload('Elena0')}${preload('Elena1')}<style>${names(6).map((n) => face(n)).join('')}</style>`));
    expect(result.status).toBe('warn');
    expect(result.message).toBe('Font loading could be improved: 6 @font-face rules missing font-display');
    expect(result.details?.totalFontLinks).toBe(6);
  });

  it('still warns of more than six faces, and counts a preload no face names', async () => {
    const faces = `<style>${names(6).map((n) => face(n, ';font-display:swap')).join('')}</style>`;
    expect((await fontLoadingRule.run(createTestContext(preload('Elena0') + faces))).status).toBe('pass');
    const result = await fontLoadingRule.run(createTestContext(preload('Elena0') + preload('Mija') + faces));
    expect(result.message).toContain('7 font files declared');
  });
});

describe('perf-preconnect and scripts the page does not wait for', () => {
  const run = (html: string) => preconnectRule.run(createTestContext(`<head>${html}</head>`));

  it('asks no hint for async, deferred and module scripts', async () => {
    for (const tag of [
      '<script async="" src="https://www.googletagmanager.com/gtag/js?id=G-CXX395KXNG"></script>',
      '<script async defer src="https://connect.facebook.net/en_US/sdk.js#xfbml=1"></script>',
      '<script type=module src=https://cdn.jsdelivr.net/npm/@cshawaus/lite-vimeo/lib/index.js></script>',
    ]) {
      expect((await run(tag)).status).toBe('pass');
    }
  });

  it('still asks one for a stylesheet or a script the parser waits for', async () => {
    const late = '<script async src="https://cdn.jsdelivr.net/npm/a.js"></script>';
    for (const tag of [
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter&display=swap">',
      '<script src="https://unpkg.com/react@18/umd/react.production.min.js"></script>',
      `${late}<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap.css">`,
    ]) {
      expect((await run(tag)).status).toBe('warn');
    }
  });
});

describe('inline code whose minifying saves little', () => {
  const js = (n: number) => minifyJsRule.run(createTestContext(`<script>${'function open() {\n        show(1);\n    }\n'.repeat(n)}</script>`));
  const css = (n: number) => minifyCssRule.run(createTestContext(`<style>${'.menu {\n        color: red;\n    }\n'.repeat(n)}</style>`));

  it('passes and names the saving under 2 KiB, warns over it', async () => {
    for (const run of [js, css]) {
      const small = await run(40);
      expect(small.status).toBe('pass');
      expect(small.message).toMatch(/^Inline (JavaScript|CSS) is not minified, but that would save only ~\d+ of its \d+ bytes$/);
      expect(small.details?.estimatedSavingsBytes).toBeGreaterThan(0);
      expect((await run(400)).status).toBe('warn');
    }
  });
});

describe('the hero of a page without a render', () => {
  const later = '<section><p>Solutions</p><img src="/ads-solutions-page-1.width-1000.png" width="1000" height="560" loading="lazy"></section>';
  const lazyHero = (html: string) => lazyHeroInHtml(createTestContext(`<body>${html}</body>`));

  it('is not the first sized image after a header that shows its own', () => {
    expect(lazyHero(`<header class="callout"><div><img src="/callout/1.jpg"><img src="/callout/2.jpg"></div><h1>Add trust to your ad buy</h1></header><main>${later}</main>`)).toBeNull();
  });

  it('still is it beside a logo, an icon or an author photo', () => {
    for (const img of ['', '<img src="/logo.png">', '<img src="/arrow.svg">', '<img src="/jane.jpg" width="48" height="48">', '<div hidden><img src="/menu.jpg"></div>']) {
      expect(lazyHero(`<header>${img}<h1>Our solutions</h1></header>${later}`)?.src).toBe('/ads-solutions-page-1.width-1000.png');
    }
    expect(lazyHero(`<header><h1>Our solutions</h1>${later}</header>`)).not.toBeNull();
  });
});

describe('perf-lazy-above-fold and a file shown twice', () => {
  const src = 'https://www.example.org/img/firefox/logo.svg';
  const run = (copy?: number) => {
    const image = { src, alt: '', hasAlt: true, isLazyLoaded: true };
    return lazyAboveFoldRule.run(
      createTestContext(`<nav><img loading="lazy" src="${src}"></nav><h1>Products</h1>`, {
        images: [image, ...['a', 'b'].map((name) => ({ ...image, src: `https://www.example.org/${name}.png`, isLazyLoaded: false })), { ...image }] as unknown as AuditContext['images'],
        cwv: { lcp: 700, lcpElement: 'div>p', lcpNode: { tag: 'p' } } as AuditContext['cwv'],
        probes: { imageSizing: { images: [{ src, naturalWidth: 640, naturalHeight: 640, width: 164, height: 164, top: 300, ...(copy && { copy }) }], screenHeight: 800 } },
      })
    );
  };

  it("does not take the shown copy for the closed menu's icon", async () => {
    expect((await run(1)).status).toBe('pass');
  });

  it('still warns when the early copy is the one shown', async () => {
    expect((await run()).status).toBe('warn');
  });

  it('reads the copy from the page', () => {
    const img = (width: number, name = src) => ({
      src: name, currentSrc: name, naturalWidth: 64, naturalHeight: 64, getBoundingClientRect: () => ({ width, height: width, top: 10 }),
    });
    const read = new Function('document', 'window', 'getComputedStyle', `return ${IMAGE_SIZING_PROBE.script}`);
    const result = read({ images: [img(0), img(64), img(32, '/other.png')] }, { scrollY: 0, innerHeight: 800 }, () => ({ display: 'block', visibility: 'visible' }));
    expect(result.images.map((entry: { copy?: number }) => entry.copy)).toEqual([1, undefined]);
  });
});

describe('perf-dom-size and the options of a list', () => {
  const options = (n: number) => '<option>Country</option>'.repeat(n);
  const run = (html: string) => domSizeRule.run(createTestContext(html));

  it('does not count those of a closed list as children to lay out', async () => {
    for (const html of [`<select id="id_country">${options(272)}</select>`, `<select><optgroup>${options(80)}</optgroup></select>`, `<datalist>${options(80)}</datalist>`]) {
      expect((await run(html)).status).toBe('pass');
    }
    expect((await run(`<select id="id_country">${options(272)}</select>`)).details).toMatchObject({ totalNodes: 273, maxChildren: 272, widestSelector: 'select#id_country' });
  });

  it('still counts them as nodes, and reports an open list or a wide list beside it', async () => {
    expect((await run(`<select>${options(900)}</select>`)).message).toBe('DOM size could be optimized: 901 DOM nodes (recommended: <800)');
    expect((await run(`<select multiple>${options(80)}</select>`)).status).toBe('warn');
    expect((await run(`<select>${options(272)}</select><ul id="menu">${'<li>x</li>'.repeat(70)}</ul>`)).message).toContain('Max children: 70 in ul#menu');
  });
});

describe('perf-page-weight', () => {
  it('says when the compressed size is an estimate', async () => {
    const html = `<p>${'text '.repeat(500)}</p>`;
    expect((await pageWeightRule.run(createTestContext(html))).message).toContain('an estimated');
    const resourceLedger = { document: { transferBytes: 900, decodedBytes: 2507 } } as AuditContext['resourceLedger'];
    expect((await pageWeightRule.run(createTestContext(html, { resourceLedger }))).message).toMatch(/^HTML document is 900B compressed/);
  });
});

describe('perf-private-static-cache and a server-side tag container', () => {
  const page = 'https://www.example.org/privacy/';
  const file = (url: string): AssetInfo => ({
    url, resourceType: 'script', statusCode: 200, headers: { 'cache-control': 'private, max-age=900' }, redirectChain: [], redirectLoop: false,
  });
  const container = file('https://gtm.example.org/script/?id=GTM-MW3R8V&l=dataLayer');
  const generated = file('https://gtm.example.org/script/TzqF5TevzcblkyNUvs2SOKmR75DezBc74bHMhjxOQuAJiMe_d6uciuj');
  const run = (...assets: AssetInfo[]) => privateStaticCacheRule.run(createTestContext('', { url: page, assets }));

  it('does not call the tags it writes static files', async () => {
    expect((await run(container, generated)).status).toBe('pass');
    expect(resourceFlags(generated, { url: page, tagServers: tagServerOrigins([container, generated]) })).not.toContain('private-cache');
  });

  it("still reports the site's own scripts", async () => {
    for (const url of ['https://gtm.example.org/lib/app.js', 'https://www.example.org/bundles/site', 'https://static.example.org/bundle?id=GTM']) {
      expect((await run(container, file(url))).details).toMatchObject({ files: [url] });
    }
    expect((await run(generated)).status).toBe('warn');
  });
});
