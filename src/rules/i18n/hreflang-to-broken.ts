import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { pageStatus } from '../../site/groups.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { agree, counted, every } from '../count.js';

export const hreflangToBrokenRule = defineRule({
  id: 'i18n-hreflang-to-broken',
  name: 'Hreflang to Broken URLs',
  description: 'Checks hreflang URLs for malformed or obviously broken URLs',
  category: 'i18n',
  weight: 10,
  run: (context: AuditContext) => {
    const { $ } = context;

    const hreflangElements = $('link[rel="alternate"][hreflang]');
    if (hreflangElements.length === 0) {
      return pass('i18n-hreflang-to-broken', 'No hreflang tags found', {
        count: 0,
      });
    }

    const brokenUrls: Array<{ hreflang: string; href: string; reason: string }> = [];
    const validUrls: Array<{ hreflang: string; href: string }> = [];

    hreflangElements.each((_, el) => {
      const $el = $(el);
      const hreflang = $el.attr('hreflang') || '';
      const href = $el.attr('href') || '';
      const trimmedHref = href.trim();

      if (!trimmedHref) {
        brokenUrls.push({ hreflang, href, reason: 'Empty href attribute' });
        return;
      }

      if (trimmedHref === '#' || trimmedHref.startsWith('#')) {
        brokenUrls.push({ hreflang, href: trimmedHref, reason: 'Fragment-only URL' });
        return;
      }

      if (trimmedHref.toLowerCase().startsWith('javascript:')) {
        brokenUrls.push({ hreflang, href: trimmedHref, reason: 'javascript: pseudo-protocol' });
        return;
      }

      try {
        const parsed = new URL(trimmedHref, baseUrlOf(context));
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          brokenUrls.push({
            hreflang,
            href: trimmedHref,
            reason: `Non-HTTP protocol: ${parsed.protocol}`,
          });
          return;
        }
        validUrls.push({ hreflang, href: parsed.href });
      } catch {
        brokenUrls.push({ hreflang, href: trimmedHref, reason: 'URL failed to parse' });
      }
    });

    const pages = context.site?.pages;
    const errorUrls: Array<{ hreflang: string; href: string; statusCode: number }> = [];
    const timeoutUrls: Array<{ hreflang: string; href: string }> = [];
    let crawled = 0;

    if (pages) {
      const normalize = context.site!.normalize;
      for (const { hreflang, href } of validUrls) {
        const info = pages.get(normalize(href));
        if (!info) continue;
        crawled++;
        const status = pageStatus(info);
        if (status === null) {
          timeoutUrls.push({ hreflang, href });
        } else if (status >= 400) {
          errorUrls.push({ hreflang, href, statusCode: status });
        }
      }
    }

    const brokenTotal = brokenUrls.length + errorUrls.length;
    // In a crawl: how many of the targets found were fetched, and so checked live
    const targetsCrawled = pages ? { targetsCrawled: crawled } : {};

    if (brokenTotal === 0 && timeoutUrls.length === 0) {
      return pass(
        'i18n-hreflang-to-broken',
        `${every(validUrls.length, 'hreflang URL')} ${agree(validUrls.length, 'is', 'are')} valid absolute URLs`,
        {
          count: validUrls.length,
          validUrls,
          ...targetsCrawled,
        }
      );
    }

    if (brokenTotal === 0) {
      return notMeasured(
        'i18n-hreflang-to-broken',
        `${counted(timeoutUrls.length, 'hreflang target')} could not be fetched during the crawl (timed out or rate-limited)`,
        {
          totalHreflang: hreflangElements.length,
          ...targetsCrawled,
          timeoutCount: timeoutUrls.length,
          timeoutUrls: timeoutUrls.slice(0, 10),
          recommendation:
            'Re-crawl or fetch these URLs manually to confirm they are reachable',
        },
        'could-not-verify'
      );
    }

    return fail(
      'i18n-hreflang-to-broken',
      `Found ${counted(brokenTotal, 'broken hreflang URL')}`,
      {
        totalHreflang: hreflangElements.length,
        ...targetsCrawled,
        brokenCount: brokenTotal,
        brokenUrls: brokenUrls.slice(0, 10),
        errorCount: errorUrls.length,
        errorUrls: errorUrls.slice(0, 10),
        timeoutUrls: timeoutUrls.slice(0, 10),
        recommendation: 'Ensure all hreflang href values are valid absolute HTTP(S) URLs that return a 200 status',
      }
    );
  },
});
