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
