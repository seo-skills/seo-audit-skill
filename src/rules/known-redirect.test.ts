import { describe, expect, it } from 'vitest';
import { createTestContext, createTestSite } from '../testing/test-context.js';
import { UrlService } from '../net/url-service.js';
import type { AuditContext } from '../types.js';
import { canonicalLoopRule } from './core/canonical-loop.js';
import { hreflangToRedirectRule } from './i18n/hreflang-to-redirect.js';
import { hreflangRule } from './i18n/hreflang.js';

/** Give the page a run that saw `url` answer this */
function saw(context: AuditContext, url: string, status: number, location?: string): void {
  const urls = new UrlService({ siteUrl: context.url });
  urls.recordFirstHop(url, { status, ...(location && { location }) });
  context.urls = urls;
}

describe('i18n-hreflang-to-redirect reads what link checks saw', () => {
  // unicef.org: the Arabic home page is linked in the language switch, and not crawled
  const AR = 'https://www.unicef.org/ar/%D8%A7%D9%84%D8%B5%D9%81%D8%AD%D8%A9';
  const page = () =>
    createTestContext(
      `<html lang="en"><head><link rel="alternate" hreflang="en" href="https://www.unicef.org/"><link rel="alternate" hreflang="ar" href="${AR}"></head></html>`,
      { url: 'https://www.unicef.org/' }
    );

  it('warns about a target that was seen to redirect', async () => {
    const context = page();
    saw(context, AR, 301, 'https://www.unicef.org/ar');
    const result = await hreflangToRedirectRule.run(context);
    expect(result.status).toBe('warn');
    expect(result.message).toBe('1 of the 1 hreflang URL this run has an answer from redirects');
    expect(result.details?.redirectingUrls).toEqual([{ hreflang: 'ar', href: AR, statusCode: 301, finalUrl: 'https://www.unicef.org/ar' }]);
  });

  it('passes targets that answered, and says how many did', async () => {
    const context = page();
    expect((await hreflangToRedirectRule.run(page())).details?.targetsAnswered).toBe(0);
    saw(context, AR, 200);
    const result = await hreflangToRedirectRule.run(context);
    expect(result.status).toBe('pass');
    expect(result.details?.targetsAnswered).toBe(1);
  });

  it('warns about a target the crawl itself followed to another page', async () => {
    const { contexts } = await createTestSite([
      { url: 'https://a.example/', html: '<link rel="alternate" hreflang="es" href="https://a.example/es/inicio">' },
      { url: 'https://a.example/es/inicio', html: '<h1>ES</h1>', redirectsTo: 'https://a.example/es' },
    ]);
    expect((await hreflangToRedirectRule.run(contexts.get('https://a.example/')!)).status).toBe('warn');
  });
});

describe('core-canonical-loop says when the canonical redirects', () => {
  const NAMED = 'https://www.smashingmagazine.com/categories/mobile/';
  const page = () =>
    createTestContext(`<link rel="canonical" href="${NAMED}">`, {
      url: 'https://www.smashingmagazine.com/categories/mobile',
      finalUrl: 'https://www.smashingmagazine.com/category/mobile',
    });

  it('back to this page, as on smashingmagazine.com', async () => {
    const context = page();
    saw(context, NAMED, 301, 'https://www.smashingmagazine.com/category/mobile/');
    const result = await canonicalLoopRule.run(context);
    expect(result.status).toBe('warn');
    expect(result.message).toBe(`The canonical (${NAMED}) redirects back to this page, so it names no other URL to index`);
  });

  it('to a third page, and not at all', async () => {
    const third = page();
    saw(third, NAMED, 301, 'https://www.smashingmagazine.com/articles/');
    expect((await canonicalLoopRule.run(third)).message).toContain('which redirects to https://www.smashingmagazine.com/articles/');
    const plain = page();
    saw(plain, NAMED, 200);
    expect((await canonicalLoopRule.run(plain)).message).toContain('search engines index that URL instead');
  });
});

describe('i18n-hreflang and x-default', () => {
  const tags = (...codes: string[]) =>
    createTestContext(codes.map((code) => `<link rel="alternate" hreflang="${code}" href="https://www.mozilla.org/${code}/">`).join(''), { url: 'https://www.mozilla.org/en-US/' });

  it('does not ask for the optional x-default, and still asks for the page itself', async () => {
    const result = await hreflangRule.run(tags('en-US', 'de', 'fr'));
    expect(result.status).toBe('pass');
    expect(result.details?.hasXDefault).toBe(false);
    expect((await hreflangRule.run(tags('de', 'fr'))).status).toBe('warn');
  });
});
