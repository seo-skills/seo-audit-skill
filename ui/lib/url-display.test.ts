/** How addresses are written: spelled out, never misleading, and told apart when they are cut */
import { describe, expect, it } from 'vitest';
import { readableUrl, shortUrls } from './url-display.js';

const seen = (urls: string[], fit: number | null, withHost: boolean | string = false) =>
  [...shortUrls(urls, fit, withHost).values()].map(({ pieces }) => pieces.map(({ text, cut }) => (cut ? '…' : text)).join(''));
const SHOP = 'https://shop.test';

describe('an address spelled out', () => {
  it.each([
    ['/%C3%A7anta/k%C4%B1rm%C4%B1z%C4%B1', '/çanta/kırmızı'],
    ['/%E3%83%96%E3%83%AD%E3%82%B0', '/ブログ'],
    ['/%F0%9F%91%9F', '/👟'],
    ['/plain/path?a=1&b=2#c', '/plain/path?a=1&b=2#c'],
    ['/%41%62%7E', '/Ab~'],
  ])('%s', (url, read) => expect(readableUrl(url)).toBe(read));

  it('keeps what has a meaning in an address', () => {
    for (const url of ['/a%2Fb', '/a%3Fb', '/a%23b', '/100%25', '/a%20b', '/q?x=%26']) expect(readableUrl(url)).toBe(url);
  });

  it('keeps what is not UTF-8, and what is broken off', () => {
    for (const url of ['/%E7anta', '/%C3', '/%ZZ', '/100%', '/%C0%AF', '/%ED%A0%80', '/%F5%80%80%80']) expect(readableUrl(url)).toBe(url);
    expect(readableUrl('/%FF%C3%A7')).toBe('/%FFç');
  });

  it('never writes a letter that turns the text around, hides or breaks the line', () => {
    // Overrides, isolates, marks, zero width, BOM, line and paragraph separators, NUL, NBSP, soft hyphen, variation selector, filler
    const hidden = ['\u202e', '\u202a', '\u2066', '\u2069', '\u200f', '\u061c', '\u200b', '\u200d', '\ufeff', '\u2028', '\u2029', '\u0000', '\n', '\u0085', '\u00a0', '\u3000', '\u00ad', '\ufe0f', '\u3164', '\ue000'];
    for (const char of hidden) {
      const escaped = encodeURIComponent(char);
      expect(readableUrl(`/a${escaped}b`)).toBe(`/a${escaped}b`);
      // Also when an address carries it as it is
      expect(readableUrl(`/a${char}b`)).toBe(`/a${escaped}b`);
    }
    expect(readableUrl('/a\ud800b')).toBe('/a%EF%BF%BDb');
  });
});

describe('the addresses of a list', () => {
  it('are whole when they fit, and when the width is not known', () => {
    expect(seen([`${SHOP}/`, `${SHOP}/a/b`], 10)).toEqual(['/', '/a/b']);
    expect(seen([`${SHOP}/${'x'.repeat(90)}`], null)).toEqual([`/${'x'.repeat(90)}`]);
    expect(seen(['not a url'], null)).toEqual(['not a url']);
  });

  it('lose their first folders before their last', () => {
    expect(seen([`${SHOP}/tr/kadin/ayakkabi/bot/siyah-deri-bot`], 24)).toEqual(['…/bot/siyah-deri-bot']);
  });

  it('keep both ends of a last part that is too long', () => {
    const [text] = seen([`${SHOP}/blog/how-to-choose-running-shoes-for-winter-2026.html`], 30);
    expect(text).toMatch(/^…\/how-to-choose.*….*2026\.html$/);
    expect(text!.length).toBeLessThanOrEqual(30);
  });

  it('show where look-alikes part, in the middle or at an end', () => {
    const long = (middle: string) => `${SHOP}/catalogue/the-very-long-common-start-of-a-name-${middle}-and-a-common-end-of-the-name`;
    const lists = [
      [long('red'), long('green'), long('blue')],
      Array.from({ length: 30 }, (_, i) => `${SHOP}/p/a-name-that-is-longer-than-its-column-is-wide-${i}`),
      Array.from({ length: 30 }, (_, i) => `${SHOP}/${i}/a-name-that-is-longer-than-its-column-is-wide/and-the-same`),
      [`${SHOP}/a/b/c/d/index.html?utm=${'x'.repeat(40)}&size=1`, `${SHOP}/a/b/c/d/index.html?utm=${'x'.repeat(40)}&size=2`],
    ];
    for (const urls of lists) {
      const shown = seen(urls, 32);
      expect(new Set(shown).size).toBe(urls.length);
      for (const text of shown) expect(text.length).toBeLessThanOrEqual(33);
    }
  });

  it('name the host when there are several, and leave out the one all know', () => {
    const urls = ['https://akademi.shop.test/a/very/long/path/to/a/page', 'https://destek.shop.test/a/very/long/path/to/a/page', `${SHOP}/b`];
    const shown = seen(urls, 34, true);
    expect(shown[0]).toMatch(/^akademi\.shop\.test…\//);
    expect(shown[1]).toMatch(/^destek\.shop\.test…\//);
    expect(seen(urls, null, 'shop.test')).toEqual(['akademi.shop.test/a/very/long/path/to/a/page', 'destek.shop.test/a/very/long/path/to/a/page', '/b']);
  });

  it('are told apart when only their spelling or their scheme differs', () => {
    expect(seen([`${SHOP}/caf%C3%A9`, `${SHOP}/cafe%CC%81`, `${SHOP}/%61`, `${SHOP}/a`], null)).toEqual(['/caf%C3%A9', '/cafe%CC%81', '/%61', '/a']);
    expect(seen(['http://shop.test/a', `${SHOP}/a`, `${SHOP}/b`], null)).toEqual(['http://shop.test/a', 'https://shop.test/a', '/b']);
  });

  it('count wide letters as two, and never cut one in half', () => {
    const [text] = seen([`${SHOP}/${encodeURIComponent('ブログの記事のとても長い題名がここにあります')}`], 20);
    expect([...text!].reduce((sum, char) => sum + (char > '\u2fff' ? 2 : 1), 0)).toBeLessThanOrEqual(20);
    expect(seen([`${SHOP}/${'👨\u{1f3fd}'.repeat(20)}`], 20)[0]).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
  });

  // Real addresses of one crawl, which came out as the same text at the width of the list
  it('are never two rows of the same text, whatever the width', () => {
    const tech = (id: string) => `https://tech.shop.test/followers?source=post_page---post_publication_info--${id}------------------------------------------`;
    const lists = [
      [tech('6c311cd88e4d'), tech('6ee7727baab0'), tech('8a2f0040aed7'), tech('93fef28d05df')],
      ['/how-to-create-a-filter-for-the-transfers', '/how-to-export-transfers', '/how-to-delete-transfers'].flatMap((path) => [`https://support.shop.test${path}`, `https://support.shop.test${path}?hsLang=en`]),
      ['/docs/api/admin-api/webhooks/conditions', '/tr/docs/api/admin-api/webhooks/conditions', '/docs/api/storefront/webhooks/conditions'].map((path) => `https://builders.shop.test${path}`),
      // They part twice, further from each other than the line is long
      ['red', 'blue'].flatMap((first) => ['one', 'two'].map((last) => `${SHOP}/${first}/${'x'.repeat(60)}/${last}/${'y'.repeat(60)}`)),
    ];
    for (const urls of lists) {
      for (const host of [true, false]) {
        for (let fit = 8; fit <= 90; fit++) expect(new Set(seen(urls, fit, host)).size, `${fit} cells: ${urls[0]}`).toBe(urls.length);
      }
    }
  });

  it('are whole, over several lines, only where no cut that short tells them apart', () => {
    const apart = ['38c552b6-6073-447c-a1ad-e53c31ee5724', '482fffab-c9c1-4cf7-88c3-057b83533783', '506d8580-ca1a-4497-b0c5-3679120fa2c6'].flatMap((category) =>
      ['small', 'medium', 'large'].map((size) => `https://themes.shop.test/tr/temalar?category=${category}&catalogSize=${size}&price=paid`)
    );
    const shown = [...shortUrls(apart, 40, true).values()];
    expect(shown.some(({ wraps }) => wraps)).toBe(true);
    for (const { wraps, pieces } of shown) expect(pieces.some(({ cut }) => cut)).toBe(!wraps);
    expect([...shortUrls(Array.from({ length: 30 }, (_, i) => `${SHOP}/p/a-name-that-is-longer-than-its-column-is-wide-${i}`), 32).values()].some(({ wraps }) => wraps)).toBe(false);
  });

  it('are all there, in order, whatever is seen of them', () => {
    const urls = [`${SHOP}/a/very/long/path/that/does/not/fit/in/its/column`, `https://other.test/%C3%A7ok/uzun/bir/adres/ve/devam%C4%B1/ile`];
    for (const [url, { origin, pieces }] of shortUrls(urls, 20, true)) expect(origin + pieces.map(({ text }) => text).join('')).toBe(readableUrl(url));
  });
});
