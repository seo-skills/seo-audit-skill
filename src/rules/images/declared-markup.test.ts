/**
 * What an image's markup declares, on shops and news sites the rules were not
 * written on, shortened. Beside each is the case it must not hide.
 */
import { describe, expect, it } from 'vitest';
import { KB, judge, page } from './test-page.js';

const result = (rule: string, body: string) => judge(rule, page(body));
const FILL = ['a', 'b', 'c'].map((name) => `<img src="/${name}.jpg" alt="Product ${name}" width="300" height="300">`).join('');

describe('images-alt-present', () => {
  it.each([
    ['role="presentation"', '<img role="presentation" src="/PE982220.jpg" class="pub__image">', 'pass'],
    ['role="none"', '<img role="none" src="/a.jpg">', 'pass'],
    ['aria-hidden on it', '<img src="/greeting.svg" aria-hidden="true">', 'pass'],
    ['aria-hidden around it', '<span aria-hidden="true"><img src="/greeting.svg"></span>', 'pass'],
    ['neither', '<img class="avatar" src="/avatar/7a08.jpg">', 'fail'],
    ['a role taken back by a name', '<img role="presentation" aria-label="Sofa" src="/a.jpg">', 'fail'],
    ['the same address once decoration and once not', '<img role="presentation" src="/a.jpg"><img src="/a.jpg">', 'fail'],
  ])('%s', async (_what, body, status) => {
    expect((await result('images-alt-present', body)).status).toBe(status);
  });
});

describe('images-alt-quality', () => {
  it.each([
    ['a template placeholder', '[unpopulated]', 'warn'],
    ['an unfilled variable', '{{ image.alt }}', 'warn'],
    ['a storage id', 'gdRwzFuw1YjTPo6TJ1sPRXWx-h1yzSKA0WPFMLf9sM1-H2E9pko9WLiQpXqgafdezh', 'warn'],
    ["a camera's name", 'FLB_4394', 'warn'],
    ['a standard', 'ISO 9001', 'pass'],
    ['a credit in brackets', '[Foto: Anadolu Ajansı]', 'pass'],
    ['words joined by hyphens', 'Samsung-Galaxy-S27-Ultra-Kamera-4K', 'pass'],
    ['one long word', 'Sicherheitsbeauftragtenverordnung', 'pass'],
  ])('%s', async (_what, alt, status) => {
    expect((await result('images-alt-quality', `<img src="/a.jpg" alt="${alt}">`)).status).toBe(status);
  });
});

describe('images-filename-quality', () => {
  it.each([
    ['a number after the id of a CMS', '6911e093344063818978aa61_1762239907357.png', 'warn'],
    ['a number and a word after it', '6911e093344063818978aa61_3-steps-to-launch.png', 'pass'],
    ["words after a camera's number", 'img_4235-2-ukraine-response2.jpg', 'pass'],
    ["a camera's number", 'IMG_4235.jpg', 'warn'],
    ['what an editor adds to one', 'IMG_4235-edited-2.jpg', 'warn'],
  ])('%s', async (_what, file, status) => {
    expect((await result('images-filename-quality', `<img src="/${file}" alt="Food aid">`)).status).toBe(status);
  });
});

describe('images-dimensions', () => {
  it.each([
    ['a padding box around it', '<span class="pub__aspect-ratio-box pub__aspect-ratio-box--square"><img class="pub__image" src="/a.jpg" alt="Sofa"></span>', 'pass'],
    ['a wrapper between the two', '<span class="hri-aspect-ratio-box"><div class="_wrapper_1gw8f_1"><img src="/a.jpg" alt="Sofa"></div></span>', 'pass'],
    ['a class that only keeps proportions', '<span class="keep-aspect-ratio"><img src="/a.jpg" alt="Sofa"></span>', 'warn'],
    ['a plain link around it', '<a class="listing-product__image-link"><img class="listing-image" src="/a.jpg" alt="Sofa"></a>', 'warn'],
  ])('%s', async (_what, body, status) => {
    expect((await result('images-dimensions', body)).status).toBe(status);
  });
});

describe('an address the page uses more than once', () => {
  it('is judged tag by tag for its dimensions', async () => {
    const logo = '<img src="/logo.svg" width="32" height="32" alt="">';
    const { status, details } = await result('images-dimensions', `${logo}${logo}<img src="/logo.svg" alt="Firefox">`);
    expect(status).toBe('warn');
    expect(details).toMatchObject({ issueCount: 1, missingBothCount: 1, totalImages: 3 });
    expect((await result('images-dimensions', logo + logo)).status).toBe('pass');
  });
});

describe('images-figure-captions', () => {
  it.each([
    ['an image that says what it shows', '<figure><img src="/a.jpg" alt="Person with a laptop bag."></figure>', 'pass'],
    ['an avatar that is no figure', '<figure role="presentation" class="bio-image"><a href="/author/v"><img src="/v.jpg" alt=""></a></figure>', 'pass'],
    ['a figure nothing describes', '<figure><img src="/a.jpg"></figure>', 'warn'],
    ['one image of two described', '<figure><img src="/a.jpg" alt="Sofa"><img src="/b.jpg" alt=""></figure>', 'warn'],
    ['a decoration over a described image', '<figure><img src="/a.jpg" alt="Sofa"><img src="/pencil.webp" alt="" aria-hidden="true"></figure>', 'pass'],
    ['a decoration over an undescribed image', '<figure><img src="/a.jpg"><img src="/pencil.webp" alt="" aria-hidden="true"></figure>', 'warn'],
    ['a drawing hidden as a whole', '<figure><div aria-hidden="true"><div><img src="/logo.webp" alt=""></div></div></figure>', 'pass'],
    ['a hidden drawing beside an undescribed image', '<figure><div aria-hidden="true"><img src="/logo.webp" alt=""></div><img src="/a.jpg"></figure>', 'warn'],
    ['a figure in a hidden box', '<div aria-hidden="true"><figure><img src="/a.jpg" alt=""></figure></div>', 'pass'],
    ['a decoration beside text', '<figure><img src="/clip.webp" alt="" aria-hidden="true"><p>Free plan</p></figure>', 'pass'],
  ])('%s', async (_what, body, status) => {
    expect((await result('images-figure-captions', body)).status).toBe(status);
  });
});

describe('images-modern-format, by what the server answers', () => {
  const COVER = '<img src="https://img.kitapyurdu.com/v1/getImage/fn:12026219/wh:7dcb1aeb6" alt="Kitap">';
  const sent = async (contentType: string | null, bytes: number, body = COVER) => {
    const context = page(body, { '': bytes });
    for (const answer of context.imageCheck!.results.values()) answer.contentType = contentType;
    return judge('images-modern-format', context);
  };

  it('reads the format of an address without an extension', async () => {
    expect((await sent('image/png', 40 * KB)).status).toBe('warn');
    expect((await sent('image/webp', 40 * KB)).status).toBe('pass');
    expect(await sent(null, 40 * KB)).toMatchObject({ status: 'not-measured', details: { unknownFormatCount: 1 } });
  });

  it('leaves out a file too small to gain from a conversion, and counts it', async () => {
    const icon = '<img src="/firefox-enterprise-64.png" alt="Firefox">';
    expect(await sent('image/png', 2552, icon)).toMatchObject({ status: 'pass', details: { smallLegacyCount: 1 } });
    expect((await sent('image/png', 8 * KB, icon)).status).toBe('warn');
  });
});

describe('what a message says', () => {
  it('names SVG in the share of modern formats when SVG is in it', async () => {
    const icons = '<img src="/user.svg" alt="User">';
    expect((await result('images-modern-format', `${icons}<img src="/news.png" alt="News">`)).message).toContain('50.0% WebP/AVIF/SVG');
    expect((await result('images-modern-format', '<img src="/a.webp" alt="A"><img src="/news.png" alt="News">')).message).toContain('50.0% WebP/AVIF)');
  });

  it('does not call an SVG small for the 1×1 WordPress writes when it cannot read the size', async () => {
    const text = `<p>${'Words of the article. '.repeat(900)}</p>`;
    const late = (src: string) => result('images-lazy-loading', `${FILL}${text}<img src="${src}" width="1" height="1" alt="Debugging">`);
    const svg = await late('/explorations-in-debugging-4.svg');
    expect(svg.status).toBe('warn');
    expect(svg.message).not.toContain('little to gain');
    expect((await late('/pixel.png')).message).toContain('little to gain');
  });
});
