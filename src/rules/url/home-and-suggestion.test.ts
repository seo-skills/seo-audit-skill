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
