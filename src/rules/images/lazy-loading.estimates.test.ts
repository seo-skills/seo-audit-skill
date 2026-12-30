/** Where an image is and how large, read from markup that says neither plainly */
import { describe, expect, it } from 'vitest';
import { SITE, judge, page } from './test-page.js';

const TEXT = `<p>${'Text. '.repeat(400)}</p>`;
const three = '<img src="/1.webp" alt=""><img src="/2.webp" alt=""><img src="/3.webp" alt="">';
const lazy = (body: string) => judge('images-lazy-loading', page(body));
const names = async (body: string) => (((await lazy(body)).details!['images'] ?? []) as Array<{ src: string }>).map(({ src }) => src.replace(`${SITE}/`, ''));

describe('images-lazy-loading: what is lazy already, or never waits', () => {
  it('takes the file of a lazy loader whose placeholder is a file of the site', async () => {
    const card = '<img src="https://cdn.example.com/2021/w-lazy-load-951.jpg" class="lazyload" data-srcset="/photo_48x27.png 48w, /photo_768x432.png 768w" alt="A">';
    expect((await lazy(three + TEXT + card)).status).toBe('pass');
    const preview = '<img src="/photo-small.jpg" class="lazyload" data-srcset="/photo-800.jpg 800w" alt="A">';
    expect((await lazy(three + TEXT + preview)).status).toBe('pass');
    expect(await names(three + TEXT + preview.replace(' class="lazyload"', '').replace('data-srcset', 'data-set'))).toEqual(['photo-small.jpg']);
  });

  it('does not name a spinner', async () => {
    expect((await lazy(`${three}${TEXT}<div class="d-none"><img src="/images/loader.gif" alt="loader"></div>`)).status).toBe('pass');
    expect(await names(`${three}${TEXT}<img src="/images/loading-dock.jpg" alt="A">`)).toEqual(['images/loading-dock.jpg']);
  });
});

describe('images-lazy-loading: how large an image is drawn', () => {
  it('reads sizes before the pixels of the file', async () => {
    const card = (n: number) => `<li><img src="/card-${n}.jpg" alt="A" width="2000" height="2000" sizes="(min-width: 1200px) 267px, 50vw"></li>`;
    expect(await names(`<h1>Shop</h1><img src="/a.svg" alt="" width="20" height="20">${card(1)}${card(2)}${card(3)}`)).toEqual([]);
    const { details } = await lazy(`${three}${TEXT}${card(4)}`);
    expect(details!['images']).toEqual([{ src: `${SITE}/card-4.jpg`, drawn: '267×267' }]);
  });

  it('does not call an image in a box a script opens small', async () => {
    const closed = '<div style="width:100%;height:0px;overflow:hidden;display:none"><img src="/compare.jpg" alt="A" style="width:100%;height:100%"></div>';
    const stretched = '<img src="/wide.jpg" alt="A" style="width:0;min-width:100%;height:0;min-height:100%">';
    for (const image of [closed, stretched]) expect((await lazy(three + TEXT + image)).message).toBe('Found 1 below-fold image not using lazy loading (100.0%)');
  });
});

describe('images-lazy-loading: what fills the first screen', () => {
  it('does not take icons without a size for content', async () => {
    const icons = ['/img/facebookIcon.svg', '/img/icon-share.svg', '/img/ico-text-minus.png'].map((src) => `<img src="${src}" alt="">`).join('');
    const share = '<img src="/x.png" class="ico" alt="">';
    expect(await names(`<h1>Workshop</h1>${icons}${share}<img src="/photo.jpg" alt="A">`)).toEqual([]);
    expect(await names(`<h1>Workshop</h1>${icons}${share}${TEXT}<img src="/photo.jpg" alt="A">`)).toEqual(['photo.jpg']);
    // "iconic" and "silicon" are words
    expect(await names(`<h1>A</h1><img src="/iconic.jpg" alt=""><img src="/silicon.jpg" alt=""><img src="/b.jpg" alt=""><img src="/c.jpg" alt="">`)).toEqual(['c.jpg']);
  });

  it('names the images of a footer below a long text, however few come before them', async () => {
    const footer = '<footer><img src="/f1.png" alt="A" width="250" height="125"><img src="/f2.png" alt="B" width="250" height="125"></footer>';
    expect(await names(`<article>${TEXT}</article>${footer}`)).toEqual(['f1.png', 'f2.png']);
    expect((await lazy(`<article><p>Short.</p></article>${footer}`)).status).toBe('pass');
  });
});
