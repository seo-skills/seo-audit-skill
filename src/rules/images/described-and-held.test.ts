/**
 * Images that need no alt text, caption or size of their own, and alt texts
 * and file names that say nothing. Beside each is the case it must not hide.
 */
import { describe, expect, it } from 'vitest';
import { judge, page } from './test-page.js';

const result = (rule: string, body: string, head = '') => judge(rule, page(body, {}, head));
const status = async (rule: string, body: string, head = '') => (await result(rule, body, head)).status;

describe('images-alt-present: an image no browser draws', () => {
  it.each([
    ['the fallback of a video', '<video src="/a.mp4"><img src="/a.jpg"></video>', 'pass'],
    ['a slider\'s hidden record of a file', '<div style="display:none"><img width="0" height="0" data-src="/a.jpg"></div>', 'pass'],
    ['the same record in a box that shows', '<div><img width="0" height="0" data-src="/a.jpg"></div>', 'fail'],
    ['a hidden image with a file of its own', '<div style="display:none"><img width="600" height="400" src="/a.jpg"></div>', 'fail'],
    ['an image beside the video', '<video src="/a.mp4"></video><img src="/a.jpg">', 'fail'],
  ])('%s: %s -> %s', async (_, body, expected) => {
    expect(await status('images-alt-present', body)).toBe(expected);
  });
});

describe('images-alt-quality', () => {
  const alt = (text: string) => `<img src="/a.jpg" alt="${text}">`;
  const NAMED = '<script type="application/ld+json">{"@type":"Organization","name":"Logo"}</script>';

  it.each([
    ['the site\'s own name, which is a generic word', alt('Logo'), NAMED, 'pass'],
    ['the same word on another site', alt('Logo'), '', 'warn'],
    ['"product image"', alt('Product Image'), '', 'warn'],
    ['a numbered product image', alt('Product 1 Image'), '', 'warn'],
    ['the same in Turkish', alt('Ürün görseli'), '', 'warn'],
    ['"product" alone', alt('Product'), '', 'pass'],
    ['a product image that says of what', alt('Red shoe product image'), '', 'pass'],
    ['a sentence that repeats its articles', alt('Het team op het dak van het kantoor in het centrum'), '', 'pass'],
    ['a repeated keyword', alt('shoes red shoes blue shoes cheap shoes'), '', 'warn'],
    ['a title the page writes too', `<h2>Dance dance dance dance to the radio</h2>${alt('Dance dance dance dance to the radio')}`, '', 'pass'],
    ['the same words nowhere else', alt('Dance dance dance dance to the radio'), '', 'warn'],
  ])('%s', async (_, body, head, expected) => {
    expect(await status('images-alt-quality', body, head)).toBe(expected);
  });
});

describe('images-figure-captions: what describes a figure', () => {
  const SPINNER = '<img src="/loading.png" alt="">';
  it.each([
    ['a loading icon beside a described photo', `<figure><img src="/a.jpg" alt="A boat">${SPINNER}</figure>`, 'pass'],
    ['a loading icon alone', `<figure><img src="/a.jpg" alt="">${SPINNER}</figure>`, 'warn'],
    ['an empty alt alone', '<figure><img src="/a.jpg" alt=""></figure>', 'warn'],
    ['no alt beside a described photo', '<figure><img src="/a.jpg" alt="A boat"><img src="/b.jpg"></figure>', 'warn'],
    ['the picture of a card whose link has a title', '<a href="/x"><figure><img src="/a.jpg" alt=""></figure><h3>How we sail</h3></a>', 'pass'],
    ['a link with nothing but the figure', '<a href="/x"><figure><img src="/a.jpg" alt=""></figure></a>', 'warn'],
  ])('%s', async (_, body, expected) => {
    expect(await status('images-figure-captions', body)).toBe(expected);
  });

  it('counts a figure once when a hidden copy of it follows', async () => {
    const figure = '<figure><img src="/a.jpg" alt=""></figure>';
    expect((await result('images-figure-captions', `${figure}<div style="display:none">${figure}</div>`)).details?.withoutCaptions).toBe(1);
    expect((await result('images-figure-captions', `<div style="display:none">${figure}</div>`)).details?.withoutCaptions).toBe(1);
  });
});

describe('images-dimensions: a place held by the parent\'s padding', () => {
  const IMG = '<img src="/a.jpg" alt="A">';
  it.each([
    ['padding of two thirds of the width', `<picture style="padding-bottom:66.67%;">${IMG}</picture>`, 'pass'],
    ['a little space under the image', `<div style="padding-bottom:5%">${IMG}</div>`, 'warn'],
    ['padding in pixels', `<div style="padding-bottom:60px">${IMG}</div>`, 'warn'],
    ['a section with text in it', `<div style="padding-top:20%"><h2>Boats</h2>${IMG}</div>`, 'warn'],
    ['several images in one box', `<div style="padding-top:20%">${IMG}<img src="/b.jpg" alt="B"></div>`, 'warn'],
  ])('%s', async (_, body, expected) => {
    expect(await status('images-dimensions', body)).toBe(expected);
  });

  it('says that a height in percent is written, and is no length', async () => {
    const { message } = await result('images-dimensions', '<img width="400" height="100%" src="/a.jpg" alt="A">');
    expect(message).toContain('missing a height in pixels (it is written in percent)');
    expect((await result('images-dimensions', '<img width="400" src="/a.jpg" alt="A">')).message).toContain('missing a height (');
  });
});

describe('images-filename-quality', () => {
  it.each([
    ['a number with the size a CMS made', '/media/14923_mini.jpg', 'warn'],
    ['a name with the size a CMS made', '/media/blue-boat_mini.jpg', 'pass'],
  ])('%s', async (_, src, expected) => {
    expect(await status('images-filename-quality', `<img src="${src}" alt="A">`)).toBe(expected);
  });

  it('reads a second slash after the options of an image service as one', async () => {
    const { message } = await result('images-filename-quality', '<img src="/cdn-cgi/image/width=80//images/blue-boat.png" alt="A">');
    expect(message).not.toContain('another domain');
  });
});
