/** What a part of an address means: a date, a version, a word of the page's language, a scheme */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { canonicalHttpMismatchRule } from '../core/canonical-http-mismatch.js';
import { getFixSuggestion } from '../../reporters/fix-suggestions.js';
import { httpHttpsDuplicateRule } from './http-https-duplicate.js';
import { nonAsciiRule } from './non-ascii.js';
import { repetitivePathRule } from './repetitive-path.js';
import { slugKeywordsRule } from './slug-keywords.js';

const at = (path: string) => createTestContext('<title>t</title>', { url: `https://example.com${path}` });

describe('url-repetitive-path', () => {
  it('reads two equal numbers as two numbers, not a segment written twice', async () => {
    for (const path of ['/2026/12/12/', '/2026/01/01/a-post/', '/blog/2019/05/05/', '/05/05/', '/about/history/2/0/0']) {
      expect([path, (await repetitivePathRule.run(at(path))).status]).toEqual([path, 'pass']);
    }
  });

  it('still fails a repeated word, and leaves alone two things of one name', async () => {
    for (const path of ['/blog/blog/', '/products/products/', '/jobs/jobs/60/0/0', '/v2/v2/']) {
      expect([path, (await repetitivePathRule.run(at(path))).status]).toEqual([path, 'fail']);
    }
    expect((await repetitivePathRule.run(at('/addons/acme/acme'))).details?.fix).toContain('leave the address as it is');
  });
});

describe('url-slug-keywords', () => {
  it('asks one version of a language homepage for no more than the homepage', async () => {
    for (const path of ['/en/6.1/', '/pt-br/v5.2/', '/en/6.1/index.html', '/2.0.3/']) {
      expect([path, (await slugKeywordsRule.run(at(path))).status]).toEqual([path, 'pass']);
    }
  });

  it('takes a number without a dot for an id', async () => {
    expect((await slugKeywordsRule.run(at('/12345'))).status).toBe('fail');
    expect((await slugKeywordsRule.run(at('/en/42'))).status).toBe('warn');
    expect((await slugKeywordsRule.run(at('/2026/12/29/101289/'))).status).toBe('warn');
  });
});

describe('url-non-ascii', () => {
  it('warns of letters, and does not tell a site to change its published addresses', async () => {
    const result = await nonAsciiRule.run(at('/%C3%BCr%C3%BCnler'));
    expect(result).toMatchObject({ status: 'warn', details: { nonAsciiCount: 2 } });
    expect(result.details?.fix).toContain('percent-encoded');
    expect(result.details?.fix).toContain('do not change one that is already published');
    expect(`${result.message} ${result.details?.fix}`).not.toMatch(/transliterate|ASCII equivalents/);
  });

  it('keeps its warning for broken percent-encoding', async () => {
    expect((await nonAsciiRule.run(at('/%C3x'))).message).toBe('URL contains malformed percent-encoding');
  });
});

describe('url-http-https-duplicate', () => {
  const judged = (canonical: string, finalUrl?: string) =>
    httpHttpsDuplicateRule.run(
      createTestContext(`<link rel="canonical" href="${canonical}">`, { url: finalUrl ? 'http://example.com/a' : 'https://example.com/a', ...(finalUrl && { finalUrl }) })
    );

  it('reads the scheme however it is written', async () => {
    expect(await judged('HTTP://example.com/a')).toMatchObject({ status: 'warn', details: { fix: 'Update canonical to use https://: https://example.com/a' } });
    expect((await judged('//example.com/a')).message).toBe('Canonical URL protocol matches page URL protocol');
    expect((await judged('/a')).message).toBe('Canonical URL is relative (no protocol mismatch possible)');
  });

  it('compares with the address that served the page', async () => {
    expect((await judged('https://example.com/a', 'https://example.com/a')).status).toBe('pass');
    expect((await judged('http://example.com/a', 'https://example.com/a')).status).toBe('warn');
  });

  it('never asks for an https canonical to become http', async () => {
    const page = createTestContext('<link rel="canonical" href="https://example.com/a">', { url: 'http://example.com/a' });
    const advice = [
      (await httpHttpsDuplicateRule.run(page)).details?.fix,
      (await canonicalHttpMismatchRule.run(page)).details?.recommendation,
    ];
    for (const text of advice) expect(text).toMatch(/^Serve this page over https.*redirect its http:\/\/ address there; leave the canonical as it is$/i);
    for (const rule of ['url-http-https-duplicate', 'core-canonical-http-mismatch']) {
      expect(getFixSuggestion(rule)).toMatch(/redirect .*http.* and (?:name|set) .*https/i);
      expect(getFixSuggestion(rule)).not.toMatch(/same protocol/);
    }
  });
});
