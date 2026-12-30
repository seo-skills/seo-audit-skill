import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { slugKeywordsRule } from './slug-keywords.js';
import { stopWordsRule } from './stop-words.js';

const at = (path: string) => createTestContext('<html><body></body></html>', { url: `https://example.com${path}` });

describe('url-slug-keywords asks no keyword of a homepage', () => {
  it.each(['/gb/en/', '/tr/tr', '/uk/en/', '/en/us/', '/ch/de/', '/index.html', '/index.php', '/gb/en/index.html', '/de/'])('passes %s', async (path) => {
    const result = await slugKeywordsRule.run(at(path));
    expect(result.status).toBe('pass');
    expect(result.message).toContain('homepage');
  });

  it('still reports a page without a name', async () => {
    expect((await slugKeywordsRule.run(at('/index.php?id=12'))).status).toBe('fail');
    expect((await slugKeywordsRule.run(at('/node/12'))).status).toBe('fail');
    expect((await slugKeywordsRule.run(at('/zz/qq/'))).status).toBe('warn');
    expect((await slugKeywordsRule.run(at('/gb/en/12/'))).status).toBe('warn');
  });
});

describe('url-stop-words suggests an address in the same folder', () => {
  it('keeps the folders and shortens the slug', async () => {
    const result = await stopWordsRule.run(at('/gb/en/ideas/awkward-and-more-that-space-under-the-stairs-pub1b3e69f1/'));
    expect(result.status).toBe('warn');
    expect(result.details?.suggestions).toEqual(['For a new address: /gb/en/ideas/awkward-space-stairs-pub1b3e69f1. Leave a published one as it is']);
  });

  it('keeps a folder made of stop words, and the file extension', async () => {
    const result = await stopWordsRule.run(at('/about/all-of-the-tools-in-the-box.html'));
    expect(result.details?.suggestions).toEqual(['For a new address: /about/tools-box.html. Leave a published one as it is']);
  });
});

describe('url-stop-words suggests no address that says something else', () => {
  it.each([
    ['a negation', '/do-not-sell-my-personal-information'],
    ['a negation without its apostrophe', '/why-you-dont-need-it-for-the-shop'],
    ['a negation split at its apostrophe', '/you-don-t-need-this-in-the-shop'],
    ['"without"', '/all-of-the-popups-without-any-code'],
    ['a question', '/blog/how-much-does-a-widget-cost'],
    ['a question that begins with a verb', '/can-i-change-the-link-of-a-code'],
    ['one word left over', '/about/this-is-all-about-pricing'],
  ])('%s', async (_what, path) => {
    const result = await stopWordsRule.run(at(path));
    expect(result.status).toBe('warn');
    expect(result.details?.suggestions).toEqual([]);
  });

  it('still shortens a slug that keeps its meaning', async () => {
    expect((await stopWordsRule.run(at('/our-commitment-to-transparency'))).details?.suggestions).toEqual(['For a new address: /commitment-transparency. Leave a published one as it is']);
  });
});

describe('url-slug-keywords reads a two-letter name', () => {
  const titled = (path: string, title: string, h1 = '') =>
    slugKeywordsRule.run(createTestContext(`<html><head><title>${title}</title></head><body><h1>${h1}</h1></body></html>`, { url: `https://example.com${path}` }));

  it('as a word when the title or the H1 uses it', async () => {
    expect((await titled('/tr/qr', 'QR Kod Oluşturucu')).status).toBe('pass');
    expect((await titled('/tr/qr', 'Kodlar', 'Ücretsiz QR')).status).toBe('pass');
    expect((await titled('/qr', 'QR codes')).message).toBe('URL contains descriptive keywords: qr');
  });

  it('as no word when the page never uses it, or it is only the folder before an id', async () => {
    expect((await titled('/tr/qr', 'Aqrar kodlar')).status).toBe('warn');
    expect((await titled('/qr', 'Codes')).status).toBe('warn');
    expect((await titled('/tr/12', 'Shop TR')).status).toBe('warn');
  });

  it('as a homepage when it is a language or a country', async () => {
    for (const path of ['/de', '/uk', '/us', '/au/', '/pt-br', '/en_GB', '/ch-de']) expect([path, (await titled(path, 'Shop')).message]).toEqual([path, 'URL is a homepage, which needs no keywords in its path']);
  });
});

describe('url-stop-words tells a name from filler', () => {
  const on = (url: string) => stopWordsRule.run(createTestContext('<html><body></body></html>', { url }));

  it('leaves the name of the site alone, as on who.int', async () => {
    const academy = await on('https://www.who.int/about/who-academy');
    expect(academy.status).toBe('pass');
    expect(academy.details?.stopWordsFound).toEqual([]);
    const invest = await on('https://www.who.int/about/funding/invest-in-who');
    expect(invest.status).toBe('pass');
    expect(invest.details?.suggestions).toEqual(['For a new address: /about/funding/invest-who. Leave a published one as it is']);
    expect((await on('https://www.who.co.uk/news/who-we-help')).details?.stopWordsFound).toEqual(['we']);
  });

  it('reads /about as the name of a section, and a short phrase as the name of a page (unicef.org)', async () => {
    expect((await on('https://example.com/about/our-team')).status).toBe('pass');
    for (const path of ['who-we-are/executive-leadership', 'what-we-do', 'about/who-we-are']) {
      const result = await on(`https://www.unicef.org/${path}`);
      expect(result.status).toBe('pass');
      expect(result.details?.stopWordsFound).toEqual([]);
    }
    expect((await on('https://example.com/about/this-is-all-about-you')).status).toBe('warn');
    expect((await on('https://example.com/who-we-are/the-people-who-do-it-with-care')).details?.suggestions).toEqual(['For a new address: /who-we-are/people-care. Leave a published one as it is']);
  });

  it('still reports the same words on another site, and filler on a site named by a stop word', async () => {
    expect((await on('https://example.com/who-academy-is-for')).status).toBe('warn');
    expect((await on('https://it.example.com/what-is-it-for-you')).details?.stopWordsFound).toContain('it');
    expect((await on('https://www.who.int/this-is-the-one')).status).toBe('warn');
  });
});
