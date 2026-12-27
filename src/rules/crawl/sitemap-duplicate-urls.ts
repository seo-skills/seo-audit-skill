import { oncePerList } from '../../site/groups.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { counted } from '../count.js';
import { comparableUrl } from './comparable-url.js';

/** The sitemap's URLs listed more than once, worked out once for all the pages of a run */
const repeatedUrls = oncePerList((sitemapUrls: string[], _: undefined) => {
  const first = new Map<string, string>();
  /** By the form compared: the repeated entry as the file has it, to be found there */
  const repeated = new Map<string, { url: string; alsoListedAs?: string }>();
  for (const url of sitemapUrls) {
    const key = comparableUrl(url);
    const earlier = first.get(key);
    if (earlier === undefined) first.set(key, url);
    else if (!repeated.has(key)) repeated.set(key, { url, ...(earlier !== url && { alsoListedAs: earlier }) });
  }
  const entries = [...repeated.values()];
  return { unique: first.size, duplicates: entries.map(({ url }) => url), otherForms: entries.filter((entry) => entry.alsoListedAs) };
});

/**
 * Rule: Sitemap Duplicate URLs
 *
 * Detects duplicate URLs within the sitemap. Duplicate entries waste
 * crawl budget and can confuse search engine crawlers about crawl
 * priority signals.
 */
export const sitemapDuplicateUrlsRule = defineRule({
  id: 'crawl-sitemap-duplicate-urls',
  name: 'Sitemap Duplicate URLs',
  description: 'Checks for duplicate URLs in sitemap',
  category: 'crawl',
  weight: 6,
  run: async (context: AuditContext) => {
    const sitemapUrls = context.sitemapUrls;

    if (!sitemapUrls || sitemapUrls.length === 0) {
      return pass(
        'crawl-sitemap-duplicate-urls',
        'No sitemap URLs available to check',
        { sitemapAvailable: false }
      );
    }

    const { unique, duplicates, otherForms } = repeatedUrls(sitemapUrls, undefined);

    const details = {
      totalUrls: sitemapUrls.length,
      uniqueUrls: unique,
      duplicateCount: duplicates.length,
      duplicates: duplicates.slice(0, 5),
      // The same page, listed once with a trailing slash and once without, say
      ...(otherForms.length > 0 && { otherForms: otherForms.slice(0, 5) }),
    };

    if (duplicates.length > 0) {
      return warn(
        'crawl-sitemap-duplicate-urls',
        `Sitemap contains ${counted(duplicates.length, 'duplicate URL')}`,
        {
          ...details,
          impact: 'Duplicate URLs waste crawl budget and may confuse crawl priority',
          recommendation: 'Remove duplicate entries from the sitemap',
        }
      );
    }

    return pass(
      'crawl-sitemap-duplicate-urls',
      `All ${sitemapUrls.length} sitemap URLs are unique`,
      details
    );
  },
});
