/** Findings that named the wrong thing, or gave advice that does not fit it, each beside the case it must not hide */
import { describe, expect, it } from 'vitest';
import type { AssetInfo, AuditContext } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { document } from '../images/test-page.js';
import { clsUnsizedImageRule } from './cls-unsized-image.js';
import { domSizeRule } from './dom-size.js';
import { duplicateJsRule } from './duplicate-js.js';
import { imageEncodingRule } from './image-encoding.js';
import { lcpHintsRule } from './lcp-hints.js';
import { pageWeightRule } from './page-weight.js';
import { privateStaticCacheRule } from './private-static-cache.js';
import { unusedCssRule } from './unused-code.js';
import { videoForAnimationsRule } from './video-for-animations.js';

const PAGE = 'https://shop.test/';
const run = (rule: { run: (context: AuditContext) => unknown }, html: string, extra: Partial<AuditContext> = {}) =>
  rule.run(createTestContext(html, { url: PAGE, ...extra })) as Awaited<ReturnType<typeof domSizeRule.run>>;
const asset = (url: string, resourceType: string, headers: Record<string, string> = {}): AssetInfo =>
  ({ url, resourceType, statusCode: 200, headers, redirectChain: [], redirectLoop: false }) as AssetInfo;

describe('perf-video-for-animations', () => {
  it.each([
    ['a JPEG made of a GIF', '<img src="https://img.test/a.gif?fm=jpg&w=900" alt="">', 'pass'],
    ['a baseline JPEG made of a GIF', '<img src="https://img.test/a.gif?format=baseline-jpeg&s=1" alt="">', 'pass'],
    ['a video made of a GIF', `<div style="background-image:url('https://img.test/a.gif?fm=mp4')"></div>`, 'pass'],
    ['a stand-in of 10 by 10', '<img src="https://img.test/f/1200x750/globe.gif/m/10x10" alt="">', 'pass'],
    ['a spacer', '<img src="/Spacer.gif" width="1" height="6" alt="">', 'pass'],
    ['a GIF', '<img src="https://img.test/f/1200x750/globe.gif" alt="">', 'warn'],
    ['a GIF the service resizes', '<img src="https://img.test/a.gif?w=900&q=80" alt="">', 'warn'],
    ['a GIF in a background', `<div style="background-image:url('/a.gif')"></div>`, 'warn'],
  ])('%s', (_, html, status) => {
    expect(run(videoForAnimationsRule, '', document(html)).status).toBe(status);
  });
});

describe('perf-duplicate-js', () => {
  const scripts = (...names: string[]) => names.map((name) => `<script src="/js/${name}"></script>`).join('');
  it.each([
    ['jQuery and its $.browser plugin', scripts('jquery.min.js', 'jquery_browser.js'), 'pass'],
    ['two jQuery files', scripts('jquery.min.js', 'jquery-1.12.4.js'), 'warn'],
    ['Vue and its browser build', scripts('vue.js', 'vue.esm-browser.js'), 'warn'],
  ])('%s', (_, html, status) => {
    expect(run(duplicateJsRule, html).status).toBe(status);
  });
});

describe('perf-dom-size', () => {
  const list = `<ul class="countries">${'<li>A</li>'.repeat(100)}</ul>`;
  it('names no list the markup hides as the widest element', () => {
    expect(run(domSizeRule, list).message).toContain('Max children: 100 in ul.countries');
    expect(run(domSizeRule, `<div style="display:none">${list}</div>`).status).toBe('pass');
    expect(run(domSizeRule, `<div hidden>${list}</div>`).details).toMatchObject({ maxChildren: 100, totalNodes: 102 });
  });
});

describe('perf-image-encoding', () => {
  const heavy = (url: string) => asset(url, 'image', { 'content-length': '300000' });
  it('leaves an advert\'s picture to its server, and names other domains', () => {
    expect(run(imageEncodingRule, '', { assets: [heavy('https://tpc.googlesyndication.com/simgad/1')] })).toMatchObject({ status: 'pass', details: { advertImages: 1 } });
    const { status, message } = run(imageEncodingRule, '', { assets: [heavy('https://shop.test/a.jpg'), heavy('https://img.test/b.jpg')] });
    expect(status).toBe('warn');
    expect(message).toContain('1 of them comes from another domain (img.test)');
    expect(run(imageEncodingRule, '', { assets: [heavy('https://cdn.shop.test/a.jpg')] }).message).not.toContain('another domain');
  });
});

describe('perf-private-static-cache', () => {
  const secret = (url: string) => asset(url, 'script', { 'cache-control': 'private, max-age=900' });
  const judge = (html: string, ...urls: string[]) => run(privateStaticCacheRule, html, { assets: urls.map(secret) }).details?.['privateFiles'];

  it('takes scripts under the path a Google tag comes from for the tag\'s', () => {
    expect(judge('', 'https://shop.test/metrics/?id=GTM-AB12', 'https://shop.test/metrics/LMOM0eQ')).toBe(0);
    expect(judge('<script id="gtm-loader" src="/metrics/"></script>', 'https://shop.test/metrics/', 'https://shop.test/metrics/Bk9A9')).toBe(0);
  });

  it('keeps files with a name, other paths and a tag at the root', () => {
    expect(judge('', 'https://shop.test/metrics/?id=GTM-AB12', 'https://shop.test/metrics/app.js', 'https://shop.test/chunk/a1')).toBe(2);
    expect(judge('', 'https://shop.test/gtm?id=GTM-AB12', 'https://shop.test/chunk/a1')).toBe(1);
  });
});

describe('perf-page-weight', () => {
  // Text that does not compress, so that the page is over the limit
  const noise = (bytes: number) => Array.from({ length: bytes }, (_, i) => String.fromCharCode(97 + ((i * i * 7919 + (i >> 3) * 104729) % 1009) % 26)).join('');
  const judge = (html: string) => run(pageWeightRule, html, { headers: { 'content-encoding': 'br', 'content-length': '150000' } }).message;

  it('fits its advice to what weighs', () => {
    expect(judge(`<p>${noise(200_000)}</p>`)).toContain('split the page');
    expect(judge(`<p>Text</p><script>var a="${noise(200_000)}"</script>`)).toContain('externalizing inline resources');
  });
});

describe('perf-unused-css', () => {
  it('gives the share that was measured', () => {
    const css = [{ url: 'https://shop.test/a.css', totalBytes: 155_167, unusedBytes: 73_946 }];
    const { status, message } = run(unusedCssRule, '', { coverage: { js: [], css } as unknown as AuditContext['coverage'] });
    expect(status).toBe('warn');
    expect(message).toBe('72 KiB unused during load in 1 CSS file, 48% of it (uncompressed)');
  });
});

describe('perf-cls-unsized-image', () => {
  const judge = (height: number) =>
    run(clsUnsizedImageRule, '', {
      cwv: { cls: 0.4, clsShift: { time: 600, value: 0.387, sources: ['main'], precedingImages: [{ element: 'img', src: '/a.png', sized: false, height, loadedAt: 590 }] } } as unknown as AuditContext['cwv'],
      probes: { imageSizing: { images: [], screenHeight: 720 } } as unknown as AuditContext['probes'],
    }).status;

  it('blames no image too low to move things that far', () => {
    expect(judge(35)).toBe('pass');
    expect(judge(400)).toBe('warn');
  });
});

describe('perf-lcp-hints', () => {
  const judge = (html: string, url: string, tag = 'div') =>
    run(lcpHintsRule, html, { cwv: { lcp: 2000, lcpResourceUrl: url, lcpNode: { tag } } as unknown as AuditContext['cwv'] });

  it('says that the image is there as a CSS background, and still warns', () => {
    const inline = judge('<div style="background-image: url(/bg.jpg)"></div>', 'https://shop.test/bg.jpg');
    expect(inline).toMatchObject({ status: 'warn', details: { inInitialHtml: false, inInitialCss: true } });
    expect(inline.message).toContain('only as a CSS background');
    expect(judge('<style>.a{background:url("/bg.jpg")}</style>', 'https://shop.test/bg.jpg').message).toContain('only as a CSS background');
    expect(judge('<div></div>', 'https://shop.test/bg.jpg').message).toContain('is not in the initial HTML');
  });

  it('points past a placeholder to the file a script loads', () => {
    const { status, message } = judge('<img src="/w-lazy-load-951.jpg" data-srcset="/shoe.jpg 900w">', 'https://shop.test/w-lazy-load-951.jpg', 'img');
    expect(status).toBe('warn');
    expect(message).toContain('is a placeholder: a script loads the file itself, /shoe.jpg');
  });
});
