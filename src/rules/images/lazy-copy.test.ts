/**
 * A lazy image whose real tag is in the `<noscript>` beside its placeholder,
 * as Next.js wrote it: one image, described by that copy. And which file of
 * a `srcset` is judged by its weight.
 */
import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createAuditContext } from '../../crawler/fetcher.js';
import type { UrlInfo } from '../../net/url-service.js';
import type { AuditContext, RuleResult } from '../../types.js';
import { getRulesByCategory } from '../registry.js';
import { imageMarkup } from './markup.js';
import { responsiveRule } from './responsive.js';
import { sizeRule } from './size.js';
import './index.js';

const DOT = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const FILL =
  'style="position:absolute;top:0;left:0;bottom:0;right:0;box-sizing:border-box;padding:0;border:none;margin:auto;display:block;width:0;height:0;min-width:100%;max-width:100%;min-height:100%;max-height:100%"';
const upload = (name: string, width: number) => `/_next/image?url=https%3A%2F%2Fcms.ikas.com%2Fwp-content%2Fuploads%2F${name}&amp;w=${width}&amp;q=75`;
const widths = (name: string) => [256, 640, 750, 1200, 1920, 3840].map((w) => `${upload(name, w)} ${w}w`).join(', ');

/** From ikas.com, 2026-12-26: the call-centre picture, with fewer widths in its srcset */
const CALL = `<span style="box-sizing:border-box;display:block;overflow:hidden;position:absolute;top:0;left:0;bottom:0;right:0"><img alt="call" src="${DOT}" decoding="async" data-nimg="fill" ${FILL}/><noscript><img alt="call" loading="lazy" decoding="async" data-nimg="fill" ${FILL} sizes="(max-width: 600px) 300px, 560px" srcSet="${widths('2025%2F02%2FFrame-427319542.png')}" src="${upload('2025%2F02%2FFrame-427319542.png', 3840)}"/></noscript></span>`;
/** From ikas.com/about-us: a photo with no alt, in either tag */
const FOUNDERS = `<span><img src="${DOT}" decoding="async" data-nimg="intrinsic" ${FILL}/><noscript><img loading="lazy" decoding="async" data-nimg="intrinsic" ${FILL} srcSet="${upload('2025%2F08%2Fikas-founders.webp', 384)} 1x, ${upload('2025%2F08%2Fikas-founders.webp', 750)} 2x" src="${upload('2025%2F08%2Fikas-founders.webp', 750)}"/></noscript></span>`;

const KB = 1024;
/** A page whose image files have the sizes `bytes` gives by the end of their address; 1 KB for the others */
function page(body: string, bytes: Record<string, number> = {}): AuditContext {
  const html = `<html><body><main>${body}</main></body></html>`;
  const context = createAuditContext('https://ikas.com/', { html, $: load(html), headers: {}, statusCode: 200, responseTime: 10 });
  const files = context.images.flatMap(({ src, loaded }) => [src, ...(loaded ?? [])]);
  const size = (url: string) => Object.entries(bytes).find(([end]) => url.endsWith(end))?.[1] ?? KB;
  context.imageCheck = {
    notChecked: new Set(),
    results: new Map(files.map((url) => [url, { url, status: 200, verdict: 'ok', contentLength: size(url) } as UrlInfo])),
  };
  return context;
}
const lazy = (attributes: string, copy: string) => page(`<img src="${DOT}" ${attributes}><noscript>${copy}</noscript>`, { '.jpg': 150 * KB });

describe('a next/image placeholder and its <noscript> copy', () => {
  const run = async (body: string, bytes?: Record<string, number>) => {
    const context = page(body, bytes);
    const results: Record<string, RuleResult> = {};
    for (const rule of getRulesByCategory('images')) results[rule.id] = await rule.run(context);
    return results;
  };

  it('is one responsive image to every image rule', async () => {
    const results = await run(CALL, { 'w=3840&q=75': 263 * KB, 'w=1200&q=75': 60 * KB });
    expect(Object.fromEntries(Object.entries(results).map(([id, { status }]) => [id, status]))).toEqual({
      'images-alt-present': 'pass',
      'images-alt-quality': 'pass',
      'images-alt-length': 'pass',
      'images-dimensions': 'pass',
      'images-lazy-loading': 'pass',
      'images-modern-format': 'pass',
      'images-size': 'pass',
      'images-responsive': 'pass',
      'images-broken': 'pass',
      'images-figure-captions': 'pass',
      // Its file is the design tool's "Frame-427319542.png"
      'images-filename-quality': 'warn',
      'images-inline-svg-size': 'pass',
      'images-picture-element': 'pass',
      'images-background-seo': 'pass',
      // Both read a render
      'images-oversized-delivery': 'not-measured',
      'images-loaded-not-shown': 'not-measured',
    });
    expect(results['images-alt-present'].details).toMatchObject({ totalImages: 1 });
    expect(results['images-responsive'].details).toMatchObject({ totalImages: 1, imagesWithSrcset: 1, imagesWithSizes: 1 });
    expect(results['images-size'].details).toMatchObject({ totalImages: 1, largestBytes: 60 * KB, statedBytes: 60 * KB });
  });

  it('still lacks its alt when neither tag has one', async () => {
    const results = await run(CALL + FOUNDERS);
    expect(results['images-alt-present']).toMatchObject({ status: 'fail', details: { missingCount: 1, totalImages: 2 } });
    expect(results['images-responsive'].status).toBe('pass');
  });
});

describe('what the <noscript> copy says', () => {
  it('is used for the alt and the size, and the placeholder for what it leaves out', () => {
    const read = (attributes: string, copy: string) => {
      const { images } = lazy(attributes, copy);
      expect(images).toHaveLength(1);
      return images[0];
    };
    expect(read('width="1" height="1"', '<img src="/a.jpg" alt="Shoes" width="800" height="600">')).toMatchObject({ alt: 'Shoes', hasAlt: true, width: '800', height: '600' });
    expect(read('alt="Loading"', '<img src="/a.jpg" alt="Shoes">')).toMatchObject({ alt: 'Shoes' });
    expect(read('alt="Shoes" width="800" height="600"', '<img src="/a.jpg">')).toMatchObject({ alt: 'Shoes', hasAlt: true, width: '800', height: '600' });
    // Not the copy's width with the placeholder's height
    expect(read('width="1" height="1"', '<img src="/a.jpg" width="800">').height).toBeUndefined();
  });

  it.each([
    ['no srcset anywhere', '', '<img src="/a.jpg">', 'warn'],
    ['a srcset of placeholders beside a copy without one', `srcset="${DOT} 1w"`, '<img src="/a.jpg">', 'warn'],
    ['a srcset on the copy', '', '<img src="/a.jpg" srcset="/s.jpg 400w, /a.jpg 1200w">', 'pass'],
    ['a <picture> in the copy', '', '<picture><source srcset="/a.webp" type="image/webp"><img src="/a.jpg"></picture>', 'pass'],
  ])('decides whether it is responsive: %s', async (_, attributes, copy, status) => {
    expect(await responsiveRule.run(lazy(attributes, copy))).toMatchObject({ status });
  });
});

describe('images-responsive', () => {
  const verdict = async (body: string) => (await responsiveRule.run(page(body, { '.jpg': 150 * KB }))).status;

  it.each([
    ['data-src alone', `<img src="${DOT}" data-src="/a.jpg">`, 'warn'],
    ['data-src and data-srcset', `<img src="${DOT}" data-src="/a.jpg" data-srcset="/a.jpg 800w, /s.jpg 400w">`, 'pass'],
    ['data-ll-srcset', `<img src="${DOT}" data-ll-src="/a.jpg" data-ll-srcset="/a.jpg 800w">`, 'pass'],
    ['loading="lazy" with srcset', '<img src="/a.jpg" loading="lazy" srcset="/a.jpg 800w">', 'pass'],
    ['loading="lazy" without', '<img src="/a.jpg" loading="lazy">', 'warn'],
    ['a lazy <picture>', `<picture><source data-srcset="/a.jpg 800w"><img src="${DOT}"></picture>`, 'pass'],
  ])('%s', async (_, body, status) => {
    expect(await verdict(body)).toBe(status);
  });

  it('warns for an address used twice, once without srcset: there every screen loads that file', async () => {
    const listed = '<img src="/a.jpg" srcset="/a.jpg 800w, /s.jpg 400w">';
    expect(await verdict(listed + listed)).toBe('pass');
    expect(await verdict(`${listed}<img src="/a.jpg">`)).toBe('warn');
    // A placeholder with a copy that has one is a responsive use
    expect(imageMarkup(page(`${CALL}${CALL}`)).size).toBe(1);
    expect(await verdict(CALL + CALL)).toBe('pass');
  });
});

describe('the file images-size judges', () => {
  /** The widest file screens load, or `src` when one of them loads that */
  const loaded = (body: string) => {
    const [{ src, loaded: files = [src] }] = page(body).images;
    return files.includes(src) ? 'src' : files[0].replace('https://ikas.com', '');
  };

  it.each([
    ['no srcset', '<img src="/big.jpg">', 'src'],
    ['widths without sizes fill the screen', '<img src="/big.jpg" srcset="/s.jpg 400w, /big.jpg 3840w">', 'src'],
    ['a small slot', '<img src="/big.jpg" sizes="200px" srcset="/s.jpg 400w, /m.jpg 800w, /big.jpg 3840w">', '/m.jpg'],
    ['the largest of what a phone and a desktop load', '<img src="/big.jpg" sizes="(max-width: 600px) 100vw, 300px" srcset="/s.jpg 600w, /m.jpg 1300w, /big.jpg 3840w">', '/m.jpg'],
    ['a condition in em, and calc()', '<img src="/big.jpg" sizes="(min-width: 20em) calc(100vw - (2 * 10px)), 10px" srcset="/s.jpg 400w, /big.jpg 3840w">', 'src'],
    // userguiding.com: 792 px at most, so 1656 px on the 2x laptop; read as the full screen it was 2880
    ['calc() worked out', '<img src="/big.jpg" sizes="(min-width: 1025px) calc(800px - 8px), calc(100vw - 32px)" srcset="/m.jpg 1656w, /big.jpg 3840w">', '/m.jpg'],
    ['calc() with a division', '<img src="/big.jpg" sizes="calc((100vw - 2rem) / 4)" srcset="/m.jpg 960w, /big.jpg 3840w">', '/m.jpg'],
    ['min(), max() and clamp()', '<img src="/big.jpg" sizes="(max-width: 500px) max(100px, 10vw), (max-width: 900px) clamp(100px, 50vw, 300px), min(100vw, 400px)" srcset="/m.jpg 800w, /big.jpg 3840w">', '/m.jpg'],
    ['calc() that is not valid fills the screen', '<img src="/big.jpg" sizes="calc(100px-20px)" srcset="/m.jpg 800w, /big.jpg 3840w">', 'src'],
    ['the 2x laptop loads it', '<img src="/big.jpg" sizes="(min-width: 1500px) 10px, (min-width: 1100px) 1000px, 10px" srcset="/m.jpg 1000w, /big.jpg 2000w">', 'src'],
    ['the monitor loads it', '<img src="/big.jpg" sizes="(min-width: 1900px) 1900px, 10px" srcset="/m.jpg 1000w, /big.jpg 2000w">', 'src'],
    ['the tablet loads it', '<img src="/big.jpg" sizes="(max-width: 600px) 10px, (max-width: 1000px) 100vw, 10px" srcset="/m.jpg 1000w, /big.jpg 2000w">', 'src'],
    ['the scaled laptop loads it', '<img src="/big.jpg" sizes="(min-width: 1500px) and (max-width: 1600px) 1500px, 10px" srcset="/m.jpg 1000w, /big.jpg 2000w">', 'src'],
    ['a bound the screen meets exactly', '<img src="/big.jpg" sizes="(max-width: 430px) 1000px, (min-width: 1920px) 10px, 10px" srcset="/m.jpg 1000w, /big.jpg 3000w">', 'src'],
    ['a lower bound the screen meets exactly', '<img src="/big.jpg" sizes="(min-width: 1920px) 1900px, 10px" srcset="/m.jpg 1000w, /big.jpg 3000w">', 'src'],
    ['a height in vh', '<img src="/big.jpg" sizes="50vh" srcset="/m.jpg 1398w, /big.jpg 3840w">', '/m.jpg'],
    ['data-sizes, where a loader keeps it', `<img src="${DOT}" data-src="/big.jpg" data-sizes="200px" data-srcset="/m.jpg 800w, /big.jpg 3840w">`, '/m.jpg'],
    ['data-sizes="auto" and a width', `<img src="${DOT}" width="200" data-src="/big.jpg" data-sizes="auto" data-srcset="/m.jpg 800w, /big.jpg 3840w">`, '/m.jpg'],
    ['a src written another way in the srcset', '<img src="https://ikas.com/big.jpg" srcset="/big.jpg 1x, /m.jpg 2x">', 'src'],
    ['auto before a length', '<img src="/big.jpg" sizes="auto, 200px" srcset="/m.jpg 800w, /big.jpg 3840w">', '/m.jpg'],
    ['WordPress: src is what a 1x laptop loads', '<img src="/a-1024.png" sizes="(max-width: 1024px) 100vw, 1024px" srcset="/a-1024.png 1024w, /a-300.png 300w, /a.png 2400w">', 'src'],
    ['densities', '<img src="/2x.jpg" srcset="/1x.jpg 1x, /2x.jpg 2x">', 'src'],
    ['src as the missing 1x', '<img src="/a.jpg" srcset="/2x.jpg 2x">', 'src'],
    ['a <picture> source for every screen', '<picture><source srcset="/a.webp" type="image/webp"><img src="/big.jpg"></picture>', '/a.webp'],
    ['a <picture> source for phones only', '<picture><source media="(max-width: 600px)" srcset="/a.webp"><img src="/big.jpg"></picture>', 'src'],
    ['a type browsers do not draw', '<picture><source srcset="/a.jxl" type="image/jxl"><img src="/big.jpg"></picture>', 'src'],
    ['a real src a loader swaps later', '<img src="/big.jpg" data-srcset="/s.jpg 100w">', 'src'],
  ])('%s', (_, body, file) => {
    expect(loaded(body)).toBe(file);
  });

  const small = '<img src="/big.jpg" sizes="200px" srcset="/m.jpg 800w, /big.jpg 3840w">';
  it('is the one browsers load, with its own weight, when src is over the limit', async () => {
    expect(await sizeRule.run(page(small, { '/big.jpg': 900 * KB, '/m.jpg': 90 * KB }))).toMatchObject({ status: 'pass', details: { largestBytes: 90 * KB, totalImages: 1 } });
    expect(await sizeRule.run(page(small, { '/big.jpg': 900 * KB, '/m.jpg': 300 * KB }))).toMatchObject({
      status: 'warn',
      details: { images: [{ src: 'https://ikas.com/m.jpg', sizeKB: 300 }] },
    });
  });

  it('is that file whatever src weighs, and src where another use has no srcset', async () => {
    expect(await sizeRule.run(page(small, { '/big.jpg': 150 * KB, '/m.jpg': 90 * KB }))).toMatchObject({ status: 'pass', details: { largestBytes: 90 * KB } });
    expect(await sizeRule.run(page(`${small}<img src="/big.jpg">`, { '/big.jpg': 900 * KB }))).toMatchObject({ status: 'warn', details: { oversizedCount: 1 } });
  });

  it('is not called fine when it was not asked', async () => {
    const context = page(small, { '/big.jpg': 900 * KB });
    context.imageCheck!.results.delete('https://ikas.com/m.jpg');
    expect(await sizeRule.run(context)).toMatchObject({ status: 'not-measured', details: { notCheckedCount: 1 } });
  });
});
