/** An image a script loads late is as late as one with loading="lazy", whatever the script calls its attribute */
import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { extractImages } from '../../crawler/fetcher.js';
import { createTestContext } from '../../testing/test-context.js';
import { videoForAnimationsRule } from '../perf/video-for-animations.js';
import { lazyLoadingRule } from './lazy-loading.js';

const FIRST = ['a', 'b', 'c'].map((name) => `<img src="/${name}.jpg" width="900" height="600">`).join('');
const TEXT = `<p>${'word '.repeat(1500)}</p>`;

function page(img: string) {
  const html = `<html><body><main><h1>Lamps</h1>${FIRST}${TEXT}${img}${TEXT}</main></body></html>`;
  return createTestContext(html, { images: extractImages(cheerio.load(html), 'https://example.com/') });
}
const status = async (img: string) => (await lazyLoadingRule.run(page(img))).status;

describe('images-lazy-loading, on images a script loads', () => {
  it.each([
    ['a small copy in src', '<img src="/f.png?w=30&h=30" data-lazy-src="/f.png?w=90&h=90" data-lazy-srcset="/f.png?w=90&h=90 1x, /f.png?w=180&h=180 2x">'],
    ['only a set of files', '<img src="/f.png?w=30" data-lazy-srcset="/f.png?w=90 1x, /f.png?w=180 2x">'],
    ['data-src beside a small copy', '<img src="/f-low.jpg" data-src="/f.jpg">'],
    ['a stand-in by name', '<img src="/img/blank.png" data-original="/f.jpg">'],
    ['a WordPress plugin of its own attribute', '<img src="/f-10.jpg" data-ll-src="/f.jpg">'],
  ])('takes for lazy: %s', async (_, img) => {
    expect(await status(img)).toBe('pass');
  });

  it.each([
    ['the same file in src, which loads at once', '<img src="/f.jpg" data-src="/f.jpg">'],
    ['the same file under another name of the attribute', '<img src="/f.jpg" data-lazy-src="/f.jpg">'],
    ['the file of src in the set', '<img src="/f.jpg" data-lazy-srcset="/f-300.jpg 300w, /f.jpg 1024w">'],
    ['the full-size file a click opens', '<img src="/f-600.jpg" data-original="/f.jpg">'],
    ['a switch that names no file', '<img src="/f.jpg" data-lazy="true">'],
    ['an empty attribute', '<img src="/f.jpg" data-src="">'],
  ])('still asks for lazy loading: %s', async (_, img) => {
    expect(await status(img)).toBe('warn');
  });
});

it('perf-video-for-animations reads a stand-in GIF by the same helper', async () => {
  const of = async (img: string) => (await videoForAnimationsRule.run(page(img))).status;
  expect(await of('<img src="/wait.gif" data-original="/f.jpg">')).toBe('pass');
  expect(await of('<img src="/dance.gif" data-src="/dance.gif">')).toBe('warn');
});
