/**
 * The URL checks read what the site wrote: the page's requested URL and its
 * internal hrefs as written, before a crawl normalises them (drops tracking
 * parameters, sorts the rest).
 */
import { describe, it, expect } from 'vitest';
import * as cheerio from 'cheerio';
import { createTestContext } from '../../testing/test-context.js';
import { createAuditContext, type FetchResult } from '../../crawler/fetcher.js';
import { trackingParamsRule } from './tracking-params.js';
import { parametersRule } from './parameters.js';
import { parameterOrderRule } from './parameter-order.js';
import { writtenSiteUrls } from './written-urls.js';

/** A page at `url` whose body links to each of `hrefs` */
function page(url: string, hrefs: string[]) {
  const html = `<html><body>${hrefs.map((href) => `<a href="${href}">x</a>`).join(' ')}</body></html>`;
  return createAuditContext(url, { html, $: cheerio.load(html), headers: {}, statusCode: 200, responseTime: 1 } as FetchResult);
}

describe('the URLs a page writes for its own site', () => {
  it('lists internal hrefs as written, once each, without fragments, and leaves other sites out', () => {
    const context = page('https://example.com/', ['/b?utm_source=x#top', '/b?utm_source=x', 'https://other.example/?utm_source=x', '/']);
    expect(writtenSiteUrls(context)).toEqual({ own: 'https://example.com/', linked: ['https://example.com/b?utm_source=x'] });
  });
});

describe('url-tracking-params', () => {
  it('flags internal links that carry tracking parameters', async () => {
    const result = await trackingParamsRule.run(page('https://example.com/', ['/pricing?utm_campaign=nav', '/about', 'https://other.example/?gclid=1']));
    expect(result.status).toBe('warn');
    expect(result.message).toBe('1 internal link carries tracking parameters: utm_campaign');
    expect(result.details).toMatchObject({ linkedUrlsWithTrackingCount: 1, linkedUrlsWithTracking: [{ url: 'https://example.com/pricing?utm_campaign=nav', parameters: ['utm_campaign'] }] });
  });

  it('still judges the requested URL first, as before', async () => {
    const result = await trackingParamsRule.run(createTestContext('<html></html>', { url: 'https://example.com/?utm_source=a' }));
    expect(result.status).toBe('warn');
    expect(result.message).toContain('URL contains 1 tracking parameter: utm_source');
  });

  it('passes a page whose URL and links are clean', async () => {
    expect((await trackingParamsRule.run(page('https://example.com/', ['/a?page=2']))).status).toBe('pass');
  });
});

describe('url-parameters', () => {
  it('flags internal links with a repeated parameter or a second "?"', async () => {
    const result = await parametersRule.run(page('https://example.com/', ['/list?tag=a&tag=b', '/search?q=x?y', '/ok?a=1']));
    expect(result.status).toBe('warn');
    expect(result.message).toBe(
      "1 internal link has a malformed query string: it contains 2 '?' characters; 1 internal link repeats the parameter (tag); a search engine may read only one of the values"
    );
    expect(result.details?.['malformedLinkCount']).toBe(2);
  });

  it('does not call a working filter malformed', async () => {
    const result = await parametersRule.run(page('https://example.com/', ['/list?type[]=a&type[]=b']));
    expect(result.status).toBe('warn');
    expect(result.message).toBe('1 internal link repeats the parameter (type[]); a search engine may read only one of the values');
  });

  it('keeps its verdict on the page URL when that is already wrong', async () => {
    const result = await parametersRule.run(createTestContext('<html></html>', { url: 'https://example.com/?a=1&a=2' }));
    expect(result.message).toBe('URL repeats the parameter (a); a search engine may read only one of the values');
  });
});

describe('url-parameter-order', () => {
  it('is advisory', () => {
    expect(parameterOrderRule.advisory).toBe(true);
  });

  it('warns when one URL is written with its parameters in two orders', async () => {
    const result = await parameterOrderRule.run(page('https://example.com/shop?color=red&size=m', ['/shop?size=m&color=red', '/shop?color=blue&size=m']));
    expect(result.status).toBe('warn');
    expect(result.details).toMatchObject({
      reorderedCount: 1,
      reordered: [['https://example.com/shop?color=red&size=m', 'https://example.com/shop?size=m&color=red']],
    });
  });

  it('passes one order per URL, and URLs with fewer than two parameters', async () => {
    expect((await parameterOrderRule.run(page('https://example.com/', ['/shop?color=red&size=m', '/shop?color=red&size=m#x', '/a?b=1']))).status).toBe('pass');
  });
});
