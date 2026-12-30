/** What the maintainers of crawled sites still found misleading in the fourth reports */
import { describe, expect, it } from 'vitest';
import { load } from 'cheerio';
import { createAuditContext } from '../crawler/fetcher.js';
import { endsAtErrorPage } from '../net/error-destination.js';
import type { AuditContext, ExternalLinkCheck, UrlInfo } from '../types.js';
import { landmarkRegionsRule } from './a11y/landmark-regions.js';
import { leadsToLocalHome } from './language-redirect.js';
import { externalRedirectRule } from './links/external-redirect.js';
import { endsAtSection } from './links/lost-page.js';
import { cachePolicyRule } from './perf/cache-policy.js';

const context = (html: string, url: string): AuditContext =>
  createAuditContext(url, { html, $: load(html), headers: {}, statusCode: 200, responseTime: 1 });

/** A page's redirecting links, each with where it ends and what it answers there */
async function judgeLinks(links: Array<[url: string, finalUrl: string, status?: number]>) {
  const page = context(links.map(([href]) => `<a href="${href}">x</a>`).join(''), 'https://shop.test/page');
  const results = new Map(
    links.map(([url, finalUrl, status = 200]) => [url, { url, finalUrl, status, verdict: status === 404 ? 'broken' : 'ok' } as UrlInfo])
  );
  return externalRedirectRule.run({ ...page, externalLinks: { enabled: true, results } as unknown as ExternalLinkCheck });
}

describe('an outside link whose redirect ends at a page that is gone', () => {
  const GONE = ['https://old.example/news/robots', 'https://new.example/news/robots', 404] as [string, string, number];

  it('is counted under the broken links alone', async () => {
    expect(await judgeLinks([GONE])).toMatchObject({
      status: 'not-measured',
      details: { countedUnder: 'links-external-valid', redirectedToGonePage: 1, gonePageRedirects: [{ url: GONE[0], finalUrl: GONE[1], status: 404 }] },
    });
  });

  it('is not among the links to point at where they end', async () => {
    expect(await judgeLinks([GONE, ['https://a.example/x', 'https://b.example/x']])).toMatchObject({
      status: 'warn',
      details: { redirectCount: 1, redirectedToGonePage: 1, redirects: [{ url: 'https://a.example/x' }] },
    });
  });
});

describe('an outside link that ends at the section above it', () => {
  it('is told from a page that only moved', () => {
    const ends = (url: string, finalUrl: string) => endsAtSection({ url, finalUrl });
    expect(ends('https://example.org/blog/some-article', 'https://www.example.org/blog')).toBe(true);
    expect(ends('https://example.org/work/cases/acme/', 'https://example.org/work/cases/')).toBe(true);
    expect(ends('https://example.org/blog/a', 'https://example.org/blog-archive')).toBe(false);
    expect(ends('https://example.org/blog/a', 'https://example.org/blog/b')).toBe(false);
    expect(ends('https://example.org/product/', 'https://example.org/product')).toBe(false);
    expect(ends('https://example.org/blog/a', 'https://example.com/blog')).toBe(false);
    expect(ends('https://example.org/blog/a', 'https://example.org/')).toBe(false);
  });

  it('gets advice of its own', async () => {
    const advice = async (finalUrl: string) => (await judgeLinks([['https://example.org/blog/some-article', finalUrl]])).details?.recommendation;
    expect(await advice('https://example.org/blog')).toContain('the section above it');
    expect(await advice('https://example.org/news/some-article')).toMatch(/^Point each link at/);
  });
});

describe('the landmarks of a page that is an account form alone', () => {
  const form = '<main><h1>Join</h1><form><input type="email"></form></main>';
  const status = async (url: string, html = form) => (await landmarkRegionsRule.run(context(html, url))).status;

  it.each(['register', 'tr/register?next=%2Fpay', 'lost-password', 'resend-activation', 'sign-up'])('asks /%s for <main> only', async (path) => {
    expect(await status(`https://example.org/${path}`)).toBe('pass');
  });

  it('asks every other page for all of them', async () => {
    expect(await status('https://example.org/about')).toBe('warn');
    expect(await status('https://example.org/cart')).toBe('warn');
    expect(await status('https://example.org/help/register')).toBe('warn');
    expect(await status('https://example.org/register', '<main><h1>Join</h1></main>')).toBe('warn');
  });
});

describe('an outside home page that sends the visitor to the one for their country', () => {
  it.each(['/tr/en/', '/uk/en', '/us-en/home', '/eu/?ir=1', '/tr/en/homepage', '/en-US'])('is no new address: %s', async (path) => {
    const link: [string, string] = ['https://brand.example/', `https://brand.example${path}`];
    expect(leadsToLocalHome(...link)).toBe(true);
    expect(await judgeLinks([link])).toMatchObject({ status: 'pass', details: { redirectedToLanguage: 1 } });
  });

  it('is told from a home page that moved, and from an inner page', () => {
    expect(leadsToLocalHome('https://brand.example/', 'https://brand.example/shop')).toBe(false);
    expect(leadsToLocalHome('https://brand.example/', 'https://brand.example/en/latest/')).toBe(false);
    expect(leadsToLocalHome('https://brand.example/', 'https://other.example/tr/')).toBe(false);
    expect(leadsToLocalHome('https://brand.example/shoes', 'https://brand.example/tr/en/')).toBe(false);
  });
});

describe('a redirect to a host kept for a bot check', () => {
  it('says nothing about the page asked for', () => {
    expect(endsAtErrorPage('https://law.example/title-16/part-233', 'https://unblock.register.example/')).toBe(true);
    expect(endsAtErrorPage('https://law.example/a', 'https://captcha.law.example/check')).toBe(true);
    expect(endsAtErrorPage('https://shop.test/', 'https://shop.test/on/store/default/PX-Show?url=%2F&frame=17986')).toBe(true);
    expect(endsAtErrorPage('https://unblock.register.example/', 'https://unblock.register.example/form')).toBe(false);
    expect(endsAtErrorPage('https://law.example/a', 'https://unblocked.example/')).toBe(false);
  });
});

describe('an outside link to the newest version of a documentation', () => {
  it('is not advised to name the version of today', async () => {
    const ends = async (url: string, finalUrl: string) => (await judgeLinks([[url, finalUrl]])).status;
    expect(await ends('https://docs.example.org/en/stable/intro/', 'https://docs.example.org/en/6.1/intro/')).toBe('pass');
    expect(await ends('https://docs.example.org/en/latest/intro/', 'https://docs.example.org/en/6.1/start/')).toBe('warn');
    expect(await ends('https://docs.example.org/en/5.0/intro/', 'https://docs.example.org/en/6.1/intro/')).toBe('warn');
    expect(await ends('https://docs.example.org/en/stable/intro/', 'https://docs.example.org/en/guide/intro/')).toBe('warn');
  });
});

describe('a Cache-Control header that arrives empty', () => {
  const judge = async (headers: Record<string, string>) => (await cachePolicyRule.run({ ...context('<p>x</p>', 'https://example.org/a'), headers })).status;

  it('is the work of the CDN when the page came from its cache', async () => {
    expect(await judge({ 'cache-control': '', 'x-vercel-cache': 'HIT' })).toBe('pass');
    expect(await judge({ 'cache-control': 's-maxage=300, stale-while-revalidate=31535700', 'x-vercel-cache': 'MISS' })).toBe('pass');
  });

  it('warns where nothing says that a cache keeps the page', async () => {
    expect(await judge({ 'cache-control': '' })).toBe('warn');
    expect(await judge({ 'cache-control': '', 'x-vercel-cache': 'MISS' })).toBe('warn');
    expect(await judge({ 'x-vercel-cache': 'HIT' })).toBe('warn');
  });
});
