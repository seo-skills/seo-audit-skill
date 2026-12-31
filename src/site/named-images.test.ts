import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { namedImages, SPARE_SIZE, TRACKING_PIXEL } from './named-images.js';
import { pageFiles } from './page-files.js';

const named = (html: string) => namedImages(load(html), 'https://shop.test/a/').map(({ url, source, unasked }) => [source, url.replace('https://shop.test', ''), ...(unasked ? [unasked] : [])]);

describe('images named outside the src of an <img>', () => {
  it('are found with the place that names them', () => {
    expect(
      named(`<video poster="/poster.jpg"></video><input type="IMAGE" src="go.png"><input type="text" src="/no.png">
        <svg><image href="/drawn.png"/><use xlink:href="/icons.svg#cart"/><use href="#own"/></svg>
        <noscript><img src="/plain.jpg"></noscript>`)
    ).toEqual([['poster', '/poster.jpg'], ['input', '/a/go.png'], ['svg', '/drawn.png'], ['svg', '/icons.svg'], ['noscript', '/plain.jpg']]);
  });

  it('have every size of a srcset and a picture, which are not asked for', () => {
    expect(named('<picture><source srcset="/s.avif 400w, /l.avif 1600w"><img src="/x.jpg" srcset="/s.jpg 400w" data-srcset="/lazy.jpg 2x"></picture>')).toEqual(
      ['/s.jpg', '/lazy.jpg', '/s.avif', '/l.avif'].map((path) => ['srcset', path, SPARE_SIZE])
    );
  });

  it('leave a tracking pixel alone: a request would be counted as a visit', () => {
    expect(named('<noscript><img height="1" width="1" style="display:none" src="https://stats.test/tr?id=1"></noscript>')).toEqual([['noscript', 'https://stats.test/tr?id=1', TRACKING_PIXEL]]);
  });

  it('leave out what names no file: a template, inline data, an address still to be filled in', () => {
    expect(named('<template><video poster="/t.jpg"></video></template><video poster="data:image/gif;base64,R0"></video><video poster="{{ poster }}"></video>')).toEqual([]);
  });

  it('do not hide the file screens load, which the image checks ask for', () => {
    const files = [{ url: 'https://shop.test/l.jpg', kind: 'image' as const, source: 'srcset' as const, unasked: SPARE_SIZE }];
    const images = [{ src: 'https://shop.test/x.jpg', loaded: ['https://shop.test/l.jpg'] }] as never;
    expect(pageFiles({ images, files })).toEqual([
      { url: 'https://shop.test/x.jpg', kind: 'image', source: 'img' },
      { url: 'https://shop.test/l.jpg', kind: 'image', source: 'srcset' },
    ]);
  });
});
