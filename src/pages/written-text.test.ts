import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { shownText } from '../crawler/fetcher.js';
import { writtenText } from './written-text.js';

const read = (html: string) => writtenText(cheerio.load(`<a>${html}</a>`)('a').toArray());

describe('the text of an element', () => {
  it('is what a link of a crawl is called', () => {
    const $ = cheerio.load('<a href="/staff"><div>Staff</div><noscript><img src="a.png"></noscript><div>All records</div></a>');
    expect(shownText($('a') as never)).toBe('Staff All records');
  });

  it.each([
    ['two blocks', '<div>Staff</div><div>All records</div>', 'Staff All records'],
    ['a block after words', 'Staff<p>All records</p>', 'Staff All records'],
    ['a line break', 'Staff<br>records', 'Staff records'],
    ['blocks in blocks', '<div><h3>Staff</h3></div><div><div>Records</div></div>', 'Staff Records'],
    ['an empty block between two words', 'Staff<div></div>records', 'Staff records'],
  ])('keeps the words of %s apart', (_, html, text) => expect(read(html)).toBe(text));

  it.each([
    ['part of a word', '<b>Sa</b>le', 'Sale'],
    ['a space that is written', '<div>Staff </div><div>records</div>', 'Staff records'],
    ['a block alone', '<div>Staff</div>', 'Staff'],
    ['a comment', 'Sta<!-- x -->ff', 'Staff'],
  ])('adds no space for %s', (_, html, text) => expect(read(html)).toBe(text));
});
