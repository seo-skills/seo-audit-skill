import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import type { UrlObservation, SiteContext } from '../types.js';
import { normalizeMessage } from '../reporters/findings.js';
import { agree, counted, every, sameWords, withoutAgreement } from './count.js';
import { createTestContext, createTestSite } from '../testing/test-context.js';
import { sitemapNon200Rule } from './crawl/sitemap-non-200.js';

const ROOT = join(__dirname, '../..');

/** Every source file a user can read a text of */
function sources(): string[] {
  return ['src', 'ui', 'electron', 'scripts'].flatMap((dir) =>
    readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.(?:tsx?|mjs)$/.test(name) && !/\.test\.tsx?$|(?:^|\/)(?:node_modules|dist)\//.test(name))
      .map((name) => join(ROOT, dir, name))
  );
}

/** The strings, templates and JSX text of a file: not its comments, regexes or code */
function texts(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  if (!/\((?:s|es|ies|ren)\)/.test(source)) return [];
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) found.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, file.endsWith('.tsx') ? ts.ScriptKind.TSX : undefined));
  return found;
}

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
    [[0], 'not-measured', '1 sitemap URL could not be fetched during the crawl (timed out or rate-limited); the other 4 read return a success status'],
    [[0, 0], 'not-measured', '2 sitemap URLs could not be fetched during the crawl (timed out or rate-limited); the other 3 read return a success status'],
    [[301, 0], 'warn', '1 sitemap URL redirects (3xx) and 1 could not be fetched during the crawl (timed out or rate-limited)'],
    [[404], 'fail', '1 sitemap URL returns an error status (1 4xx)'],
    [[404, 500, 500], 'fail', '3 sitemap URLs return an error status (2 5xx, 1 4xx)'],
    [[], 'pass', 'All 5 sitemap URLs the crawl fetched or checked return a success status'],
  ])('%j', async (statuses, status, message) => expect(await say(...statuses)).toMatchObject({ status, message }));
});

describe('counts in messages', () => {
  it('takes "cookies" for more than one cookie', () => {
    expect(normalizeMessage('2 cookies have no SameSite attribute')).toBe(normalizeMessage('1 cookie has no SameSite attribute'));
  });

  it('counts one as one', () => {
    expect([counted(0, 'link'), counted(1, 'link'), counted(2, 'entry', 'entries')]).toEqual(['0 links', '1 link', '2 entries']);
    expect([every(1, 'link'), every(3, 'link')]).toEqual(['The 1 link', 'All 3 links']);
  });

  it('picks the word that goes with a count', () => {
    expect([agree(1, 'has', 'have'), agree(2, 'has', 'have'), agree(0, 'has', 'have')]).toEqual(['has', 'have', 'have']);
  });

  it('writes "(s)" after a noun in no text of the program', () => {
    const found = sources().flatMap((file) => texts(file).filter((text) => /[A-Za-z]\((?:s|es|ies|ren)\)/.test(text.replace(/\bhttp\(s\)/g, ''))).map((text) => `${relative(ROOT, file)}: ${text}`));
    expect(found).toEqual([]);
  });

  it('groups the wording for one with the wording for many, at every place that picks between them', () => {
    const pairs = sources().flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/\bagree\([^']+, '([^']+)', '([^']+)'\)/g)].map(([, one, many]) => [one!, many!]));
    expect(pairs.length).toBeGreaterThan(100);
    expect(pairs.filter(([one, many]) => withoutAgreement(one!) !== withoutAgreement(many!))).toEqual([]);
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

describe('a message an older version stored', () => {
  it.each([
    ['robots.txt has 1 syntax issue(s)', 'robots.txt has 1 syntax issue'],
    ['Sitemap has 2 validation issue(s) but contains 1 entries', 'Sitemap has 2 validation issues but contains 1 entry'],
    ['1 image(s) were downloaded but are not shown', '1 image was downloaded but is not shown'],
    ['All 1 inbound internal link(s) are nofollow', 'The 1 inbound internal link is nofollow'],
    ['2 link address(es) are mistyped', '2 link addresses are mistyped'],
  ])('"%s" says the same as "%s"', (old, now) => {
    expect(sameWords(old, now)).toBe(true);
    expect(sameWords(now, old)).toBe(true);
    expect(normalizeMessage(old)).toBe(normalizeMessage(now));
  });

  it('still differs when the count or the finding does', () => {
    expect(sameWords('robots.txt has 1 syntax issue(s)', 'robots.txt has 2 syntax issues')).toBe(false);
    expect(sameWords('robots.txt has 1 syntax issue(s)', 'robots.txt has 1 other issue')).toBe(false);
    expect(sameWords('1 URL redirects to /page', '1 URL redirects to /pages')).toBe(false);
    expect(sameWords(null, 'robots.txt has 1 syntax issue')).toBe(false);
  });
});
