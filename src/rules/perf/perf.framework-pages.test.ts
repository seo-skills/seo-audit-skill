import { randomBytes } from 'node:crypto';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { describe, it, expect } from 'vitest';
import { createAuditContext, type FetchResult } from '../../crawler/fetcher.js';
import { parseHtml } from '../../pages/parse-html.js';
import { createTestContext } from '../../testing/test-context.js';
import { fontLoadingRule } from './font-loading.js';
import { jsFileSizeRule } from './js-file-size.js';
import { lazyHeroInHtml } from './lazy-hero.js';
import { minifyJsRule } from './minify-js.js';
import { pageWeightRule } from './page-weight.js';
import { videoForAnimationsRule } from './video-for-animations.js';

/** What frameworks and their hosts write into a page, each beside the closest real fault */
const page = (html: string) =>
  createAuditContext('https://example.com/', { html, $: parseHtml(html), headers: {}, statusCode: 200, responseTime: 1 } as FetchResult);

describe('perf-js-file-size and page data', () => {
  const kb = (n: number) => 'x'.repeat(n * 1024);
  const next = (n: number) => `<script>self.__next_f.push([1,"${kb(n)}"])</script>`;
  const router = (n: number) => `<script>window.__reactRouterContext.streamController.enqueue("${kb(n)}")</script>`;
  const run = (html: string) => jsFileSizeRule.run(createTestContext(html));

  it('names the data apart and does not ask to move it to a file', async () => {
    for (const data of [next, router]) {
      const result = await run(data(200));
      expect(result.status).toBe('fail');
      expect(result.message).toContain('200KB of it is page data');
      expect(result.message).not.toContain('externalize');
      expect(result.details).toMatchObject({ pageDataScriptCount: 1, inlineScriptCount: 1 });
      expect((await run(data(60))).status).toBe('warn');
    }
  });

  it('still asks to move code out, beside the data or alone', async () => {
    const code = `<script>var a="${kb(160)}"</script>`;
    const alone = await run(code);
    expect(alone.message).toMatch(/externalize large scripts for caching$/);
    expect(alone.details?.pageDataBytes).toBe(0);
    expect((await run(code + next(10))).message).toMatch(/externalize large scripts for caching; 10KB of it is page data/);
  });
});

describe('perf-page-weight estimates with what the server sent', () => {
  // Hex digits: half the size once coded, and Brotli gets closer to that than gzip
  const html = `<p>${randomBytes(98_000).toString('hex')}</p>`;
  const run = (encoding?: string) =>
    pageWeightRule.run(createTestContext(html, { headers: encoding ? { 'content-encoding': encoding } : {} }));

  it('uses Brotli for a response that came as br', async () => {
    const result = await run('br');
    expect(result.message).toContain('(with Brotli here, as the server does');
    expect(result.details).toMatchObject({
      transferMethod: 'brotli',
      transferMeasured: false,
      transferBytes: brotliCompressSync(html, { params: { [constants.BROTLI_PARAM_QUALITY]: 3 } }).length,
    });
  });

  it('uses gzip for every other one', async () => {
    for (const encoding of [undefined, 'gzip', 'zstd']) {
      const result = await run(encoding);
      expect(result.message).toContain('gzipped here');
      expect(result.details).toMatchObject({ transferMethod: 'gzip', transferBytes: gzipSync(html).length });
    }
  });
});

describe('perf-font-loading and fonts split by unicode-range', () => {
  const face = (family: string, weight: string, file: string, range = '') =>
    `@font-face{font-family:'${family}';font-weight:${weight};font-display:swap;src:url(/fonts/${file}.woff2)format("woff2")${range && `;unicode-range:${range}`}}`;
  const RANGES = { latin: 'U+0-FF', 'latin-ext': 'U+100-2BA', cyrillic: 'U+400-45F' };
  const sliced = (family: string, weight: string, file = `${family}-${weight}`) =>
    Object.entries(RANGES).map(([name, range]) => face(family, weight, `${file}-${name}`, range)).join('');
  const run = (css: string) =>
    fontLoadingRule.run(createTestContext(`<link rel="preload" as="font" href="/fonts/Inter-400-latin.woff2"><style>${css}</style>`));

  it('counts the slices of a font as one', async () => {
    const result = await run(['400', 'normal', '500', '700'].map((weight) => sliced('Inter', weight)).join(''));
    expect(result.status).toBe('pass');
    // `normal` is 400
    expect(result.details).toMatchObject({ totalFontLinks: 3, fontFileCount: 12 });
  });

  it('counts the weights of a sliced variable font by their files', async () => {
    const weights = ['100', '200', '300', '400', '500', '600', '700', '800'];
    const result = await run(weights.map((weight) => sliced('Inter', weight, 'Inter-variable')).join(''));
    expect(result.details).toMatchObject({ totalFontLinks: 2, fontFileCount: 4 });
  });

  it('still warns of more than six fonts, split or not', async () => {
    const weights = ['100', '200', '300', '400', '500', '600', '700'];
    const split = await run(weights.map((weight) => sliced('Inter', weight)).join(''));
    expect(split.status).toBe('warn');
    expect(split.message).toContain('7 fonts declared, in 21 files split by unicode-range');
    const whole = await run(weights.map((weight) => face('Inter', weight, `Inter-${weight}-latin`)).join(''));
    expect(whole.message).toContain('7 font files declared');
  });
});

describe('perf-minify-js and a comment', () => {
  const code = `var a=[${'1,'.repeat(3000)}1];`;
  const run = (...scripts: string[]) => minifyJsRule.run(createTestContext(scripts.map((script) => `<script>${script}</script>`).join('')));

  it('does not start in the string of one script and end in the next', async () => {
    const result = await run(`console.error("/assets/* cannot be reached");${code}`, `${code}/* end */`);
    expect(result).toMatchObject({ status: 'pass', details: { blockCommentBytes: 9 } });
  });

  it('still counts in each script', async () => {
    const comment = `/* ${'Explains the code. '.repeat(80)}*/`;
    const result = await run(comment + code, comment + code);
    expect(result).toMatchObject({ status: 'warn', details: { blockCommentBytes: comment.length * 2 } });
  });
});

describe('perf-video-for-animations behind an image service', () => {
  const served = '/_next/image?url=%2Fassets%2Fdemo.gif&amp;w=3840&amp;q=75';

  it('finds the GIF, also in the <noscript> copy, and does not call it animated for certain', async () => {
    const placeholder = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP';
    for (const html of [`<img src="${served}">`, `<img src="${placeholder}"><noscript><img src="${served}"></noscript>`]) {
      const result = await videoForAnimationsRule.run(page(html));
      expect(result).toMatchObject({ status: 'warn', details: { gifCount: 1, throughImageService: 1 } });
      expect(result.message).toContain('likely animated, not certainly');
    }
  });

  it('leaves out other files and a service asked for another format', async () => {
    for (const src of ['/_next/image?url=%2Fdemo.png&amp;w=640', '/_image?href=%2Fdemo.gif&amp;f=webp']) {
      expect((await videoForAnimationsRule.run(page(`<img src="${src}">`))).status).toBe('pass');
    }
    expect((await videoForAnimationsRule.run(page('<img src="/demo.gif">'))).message).not.toContain('image service');
  });
});

describe('the first large image after the H1', () => {
  const img = (className: string, size = '') => `<h1>Ann Lee</h1><img class="${className}" src="/how-to-sell-cover-image.jpg" alt="" loading="lazy"${size}>`;

  it('is not a cover drawn as a thumbnail in a list', () => {
    expect(lazyHeroInHtml(page(img('Author-module__x1__thumb')))).toBeNull();
  });

  it('is one with no such class, with a written width, or named after a post thumbnail', () => {
    for (const html of [img('Author-module__x1__cover'), img('thumb', ' width="1200" height="630"'), img('wp-post-image size-post-thumbnail')]) {
      expect(lazyHeroInHtml(page(html))?.where).toBe('is the first large image after the H1');
    }
  });
});
