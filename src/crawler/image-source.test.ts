import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import type { AuditContext } from '../types.js';
import { altPresentRule } from '../rules/images/alt-present.js';
import { brokenRule } from '../rules/images/broken.js';
import { responsiveRule } from '../rules/images/responsive.js';
import { sizeRule } from '../rules/images/size.js';
import { modernFormatRule } from '../rules/images/modern-format.js';
import type { UrlInfo } from '../net/url-service.js';
import { createAuditContext } from './fetcher.js';
import { srcsetUrls } from './image-source.js';

const DOT = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
const URL_ = 'https://example.com/shop/';

const page = (body: string) => {
  const html = `<html><body>${body}</body></html>`;
  return createAuditContext(URL_, { html, $: load(html), headers: {}, statusCode: 200, responseTime: 10 });
};
const sources = (body: string) => page(body).images.map((image) => image.src.replace('https://example.com', ''));

describe('the file a lazy image shows', () => {
  it.each([
    ['data-src', `<img src="${DOT}" data-src="/a.jpg">`],
    ['data-lazy-src', `<img src="${DOT}" data-lazy-src="/a.jpg">`],
    ['data-original', `<img src="${DOT}" data-original="/a.jpg">`],
    ['data-srcset', `<img src="${DOT}" data-srcset="/a.jpg 400w, /b.jpg 800w">`],
    ['srcset beside a data: src', `<img src="${DOT}" srcset="/a.jpg 1x, /b.jpg 2x">`],
    ['srcset and no src', `<img srcset="/a.jpg 1x">`],
    ['a picture source', `<picture><source data-srcset="/a.jpg 1x"><img src="${DOT}"></picture>`],
    ['the noscript copy after it', `<img src="${DOT}"><noscript><img src="/a.jpg" alt="x"></noscript>`],
    ['the noscript copy before it', `<noscript><img src="/a.jpg"></noscript><img src="${DOT}">`],
    ['a placeholder file', `<img src="/img/blank.gif" data-src="/a.jpg">`],
    ['no src', `<img data-src="/a.jpg">`],
    ['an empty src', `<img src="" data-src="/a.jpg">`],
  ])('is read from %s, once', (_, body) => {
    expect(sources(body)).toEqual(['/a.jpg']);
    expect(page(body).images[0].isLazyLoaded).toBe(!/ srcset/.test(body));
  });

  it('gives each placeholder its own noscript copy', () => {
    const one = (name: string) => `<img src="${DOT}"><noscript><img src="/${name}.jpg"></noscript>`;
    expect(sources(`${one('a')}${one('b')}<img src="${DOT}">`)).toEqual(['/a.jpg', '/b.jpg']);
  });

  it('keeps a real src, whatever the data attributes hold', () => {
    expect(sources('<img src="/thumb.jpg" data-src="/full.jpg">')).toEqual(['/thumb.jpg']);
    expect(sources('<img src="/loading-dock-photo.jpg" alt="">')).toEqual(['/loading-dock-photo.jpg']);
  });

  it('fills a width template and passes over one it cannot fill', () => {
    expect(sources(`<img src="${DOT}" data-src="/a_{width}x.jpg" data-widths="[180, 360]">`)).toEqual(['/a_180x.jpg']);
    expect(sources(`<img src="${DOT}" data-src="{{ item.src }}">`)).toEqual([]);
  });

  it.each([
    ['ng-repeat around it', '<ul><li ng-repeat="r in results"><img src="{{r.ImageUrl}}"></li></ul>'],
    ['data-ng-if on it', '<img data-ng-if="r" src="{{ r.ImageUrl }}">'],
    ['v-for around it', '<div v-for="r in results"><img src="/img/{{ r.file }}"></div>'],
    ['x-cloak around it', '<div x-cloak><img src="{{ r.file }}"></div>'],
  ])('leaves out a src a framework fills in, with %s', (_, body) => {
    expect(sources(`${body}<img src="/a.jpg">`)).toEqual(['/a.jpg']);
  });

  it('keeps a src nothing fills in, and the images beside one that is filled in', () => {
    expect(sources('<div class="card"><img src="{{hero}}"></div>')).toEqual(['/shop/%7B%7Bhero%7D%7D']);
    expect(sources('<div ng-app="shop"><img src="{{hero}}"><img src="/gone.jpg"></div>')).toEqual(['/gone.jpg']);
    expect(sources('<div ng-app="shop"><img src="{{hero}}" data-src="/real.jpg"></div>')).toEqual(['/real.jpg']);
  });

  it('fills a width template that names no widths with 640', () => {
    expect(sources(`<img src="${DOT}" data-src="/a_{width}x.jpg">`)).toEqual(['/a_640x.jpg']);
  });

  it('is read from the noscript copy after what wraps the placeholder alone', () => {
    const copy = (name: string) => `<noscript><img src="/${name}.jpg" alt="Red shoe" width="800" height="600"></noscript>`;
    const wrapped = (name: string) => `<div class="ph"><span><img src="${DOT}" alt=""></span></div>${copy(name)}`;
    expect(sources(wrapped('a') + wrapped('b'))).toEqual(['/a.jpg', '/b.jpg']);
    expect(page(wrapped('a')).images[0]).toMatchObject({ alt: 'Red shoe', width: '800', isLazyLoaded: true });
    // Not where the wrapper holds more than the image, and not a visit counter
    expect(sources(`<div><img src="${DOT}"><p>Text</p></div>${copy('a')}`)).toEqual([]);
    expect(sources(`<div><img src="${DOT}"></div><noscript><img height="1" width="1" style="display:none" src="https://www.facebook.com/tr?id=1"></noscript>`)).toEqual([]);
  });

  it('is not read from a <template>, unless the template is a shadow root', () => {
    const { images, figures, pictureElements } = page('<template><figure><picture><img src="/t.jpg"></picture></figure></template><img src="/a.jpg">');
    expect(images.map(({ src }) => src)).toEqual(['https://example.com/a.jpg']);
    expect([figures, pictureElements]).toEqual([[], []]);
    expect(sources('<x-card><template shadowrootmode="open"><img src="/s.jpg"></template></x-card>')).toEqual(['/s.jpg']);
  });

  // A browser splits a srcset at ASCII whitespace alone (WHATWG HTML)
  it('keeps a no-break space inside a file name', () => {
    expect(srcsetUrls('/a\u202fb\u00a0c.jpg 1080w,\n/d.jpg 300w')).toEqual(['/a\u202fb\u00a0c.jpg', '/d.jpg']);
  });

  it('keeps a comma inside the parentheses of a srcset descriptor', () => {
    expect(srcsetUrls('/a.jpg (x, y) 1x, /b.jpg 2x')).toEqual(['/a.jpg', '/b.jpg']);
  });

  it('has no other file to name when every screen loads a relative src', () => {
    expect(page('<img src="/a.jpg" srcset="/a.jpg 1x">').images[0].loaded).toBeUndefined();
    expect(page('<img src="/a.jpg" srcset="/a.jpg 1x, /b.jpg 2x">').images[0].loaded).toEqual(['https://example.com/b.jpg', 'https://example.com/a.jpg']);
  });

  it('counts a real src with a data-src beside it as lazy', () => {
    expect(page('<img src="/thumb.jpg" data-src="/full.jpg">').images[0].isLazyLoaded).toBe(true);
    expect(page('<img src="/thumb.jpg">').images[0].isLazyLoaded).toBe(false);
  });

  it('leaves out an image drawn inline and a flag', () => {
    expect(sources(`<img src="${DOT}" alt=""><img src="${DOT}" data-lazy="true">`)).toEqual([]);
  });
});

describe('the image rules on lazy images', () => {
  const missing = Array.from({ length: 6 }, (_, i) => `<img src="${DOT}" data-src="/missing${i}.jpg">`).join('');

  const checked = (context: AuditContext, answer: Partial<UrlInfo>): AuditContext => ({
    ...context,
    imageCheck: {
      notChecked: new Set(),
      results: new Map(context.images.map(({ src }) => [src, { url: src, contentLength: null, ...answer } as UrlInfo])),
    },
  });

  it('report missing alt text, dead files, heavy files and old formats', async () => {
    const context = page(missing);
    expect(await altPresentRule.run(context)).toMatchObject({ status: 'fail', details: { missingCount: 6 } });
    expect(await modernFormatRule.run(context)).toMatchObject({ status: 'warn' });
    expect(await brokenRule.run(checked(context, { status: 404, verdict: 'broken' }))).toMatchObject({ status: 'fail', details: { brokenCount: 6 } });
    expect(await sizeRule.run(checked(context, { status: 200, verdict: 'ok', contentLength: 900_000 }))).toMatchObject({ status: 'warn', details: { oversizedCount: 6 } });
  });

  it('see the sizes a lazy srcset offers', async () => {
    const context = page(`<img src="${DOT}" data-srcset="/a.jpg 400w, /b.jpg 800w" width="800" height="600" alt="">`);
    expect(await responsiveRule.run(context)).toMatchObject({ status: 'pass', details: { imagesWithSrcset: 1 } });
  });

  it('count an image once when the rendered page has it with a real src', async () => {
    const context = page(missing);
    context.renderedHtml = missing.replaceAll(`src="${DOT}" data-src`, 'src');
    context.rendered$ = page(context.renderedHtml).$;
    expect(await altPresentRule.run(context)).toMatchObject({ details: { totalImages: 6 } });
  });
});
