import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { UrlObservation, SiteContext } from '../types.js';
import { normalizeMessage } from '../reporters/findings.js';
import { counted, every } from './count.js';
import { createTestContext, createTestSite } from '../testing/test-context.js';
import { sitemapNon200Rule } from './crawl/sitemap-non-200.js';

const URLS = ['https://example.com/', ...Array.from({ length: 4 }, (_, i) => `https://example.com/${i}`)];

/** The rule over a sitemap whose URLs answered `statuses`, in order; the rest answer 200, 0 is no answer */
async function say(...statuses: number[]) {
  const { site } = await createTestSite([{ url: URLS[0], html: '<html></html>' }]);
  const formStatus = new Map(URLS.map((url, i) => [url, { status: statuses[i - 1] ?? 200, finalStatus: 200 } as unknown as UrlObservation]));
  const context = createTestContext('<html></html>', { sitemapUrls: URLS, site: { ...site, formStatus } as SiteContext });
  return sitemapNon200Rule.run(context);
}

describe('crawl-sitemap-non-200 says what it found, and no zeros', () => {
  it.each<[number[], string, string]>([
    [[301], 'warn', '1 sitemap URL redirects (3xx)'],
    [[301, 302], 'warn', '2 sitemap URLs redirect (3xx)'],
    [[0], 'warn', '1 sitemap URL could not be fetched during the crawl (timed out or rate-limited)'],
    [[0, 0], 'warn', '2 sitemap URLs could not be fetched during the crawl (timed out or rate-limited)'],
    [[301, 0], 'warn', '1 sitemap URL redirects (3xx) and 1 could not be fetched during the crawl (timed out or rate-limited)'],
    [[404], 'fail', '1 sitemap URL returns an error status (1 4xx)'],
    [[404, 500, 500], 'fail', '3 sitemap URLs return an error status (2 5xx, 1 4xx)'],
    [[], 'pass', 'All 5 sitemap URLs the crawl fetched or checked return a success status'],
  ])('%j', async (statuses, status, message) => expect(await say(...statuses)).toMatchObject({ status, message }));
});

describe('counts in messages', () => {
  it('counts one as one', () => {
    expect([counted(0, 'link'), counted(1, 'link'), counted(2, 'entry', 'entries')]).toEqual(['0 links', '1 link', '2 entries']);
    expect([every(1, 'link'), every(3, 'link')]).toEqual(['The 1 link', 'All 3 links']);
  });

  it('leaves no "(s)" in a message of a crawl rule', () => {
    const dir = join(__dirname, 'crawl');
    for (const file of readdirSync(dir).filter((name) => !name.endsWith('.test.ts'))) {
      expect(readFileSync(join(dir, file), 'utf8').match(/\w\((?:s|es|ies)\)[ ,:;]/g), file).toBeNull();
    }
  });

  it.each([
    ['Found 1 broken internal link out of 24', 'Found 2 broken internal links out of 9'],
    ['1 sitemap URL is disallowed by robots.txt', '3 sitemap URLs are disallowed by robots.txt'],
    ['1 sitemap entry has an unparseable <lastmod>', '2 sitemap entries have an unparseable <lastmod>'],
    ['1 hreflang target does not annotate this page', '2 hreflang targets do not annotate this page'],
  ])('"%s" and "%s" stay one finding in a report', (one, many) => expect(normalizeMessage(one)).toBe(normalizeMessage(many)));

  it('keeps different findings apart', () => {
    expect(normalizeMessage('Found 1 broken internal link')).not.toBe(normalizeMessage('Found 1 broken external link'));
    expect(normalizeMessage('Page has no title')).not.toBe(normalizeMessage('Page has no description'));
  });
});
