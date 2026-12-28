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
    const result = await stopWordsRule.run(at('/gb/en/ideas/awkward-no-more-that-space-under-the-stairs-pub1b3e69f1/'));
    expect(result.status).toBe('warn');
    expect(result.details?.suggestions).toEqual(['Consider: /gb/en/ideas/awkward-space-stairs-pub1b3e69f1']);
  });

  it('keeps a folder made of stop words, and the file extension', async () => {
    const result = await stopWordsRule.run(at('/about/what-is-in-the-box.html'));
    expect(result.details?.suggestions).toEqual(['Consider: /about/what-box.html']);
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
    expect(invest.details?.suggestions).toEqual(['Consider: /about/funding/invest-who']);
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
    expect((await on('https://example.com/who-we-are/the-ones-who-do-it-for-you')).details?.suggestions).toEqual(['Consider: /who-we-are/ones']);
  });

  it('still reports the same words on another site, and filler on a site named by a stop word', async () => {
    expect((await on('https://example.com/who-academy-is-for')).status).toBe('warn');
    expect((await on('https://it.example.com/what-is-it-for-you')).details?.stopWordsFound).toContain('it');
    expect((await on('https://www.who.int/this-is-the-one')).status).toBe('warn');
  });
});
