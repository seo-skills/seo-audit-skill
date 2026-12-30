import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { sitemapUnread } from '../sitemap-text.js';
import { counted } from '../count.js';

const MAX_LISTED = 10;

interface CrossDuplicateEntry {
  url: string;
  sitemaps: string[];
}

export const sitemapCrossDuplicatesRule = defineRule({
  id: 'crawl-sitemap-cross-duplicates',
  name: 'URLs in Multiple Sitemaps',
  description:
    'Flags page URLs declared by more than one sitemap document of the same kind',
  category: 'crawl',
  weight: 2,
  run: (context: AuditContext) => {
    const site = context.site;
    const pages = site?.pages;
    const sitemapUrls = context.sitemapUrls;

    if (!site || !pages) {
      return notMeasured(
        'crawl-sitemap-cross-duplicates',
        'Per-page crawl data needs a multi-page crawl - run with --crawl to build it', undefined, 'needs-crawl'
      );
    }

    if (!sitemapUrls || sitemapUrls.length === 0) {
      const unread = sitemapUnread('crawl-sitemap-cross-duplicates', context);
      if (unread) return unread;
      return notMeasured(
        'crawl-sitemap-cross-duplicates',
        'No sitemap URLs available to check for cross-sitemap duplication'
      );
    }

    const urlSources = context.sitemapUrlSources;
    if (!urlSources) {
      return notMeasured(
        'crawl-sitemap-cross-duplicates',
        'Which sitemap documents declared each URL was not recorded, so cross-sitemap duplication cannot be checked'
      );
    }

    // An image, news or video sitemap names the pages its files are on, which
    // the plain sitemap lists too: only two files of one kind repeat each other
    const media = new Map((context.sitemapDocuments ?? []).flatMap((doc) => (doc.media ? [[doc.url, doc.media] as const] : [])));
    const duplicates: CrossDuplicateEntry[] = [];
    let mediaListings = 0;
    for (const [url, sources] of urlSources) {
      if (sources.length < 2) continue;
      const kinds = sources.map((source) => media.get(source));
      const repeated = sources.filter((_, at) => kinds.some((kind, other) => other !== at && kind === kinds[at]));
      if (repeated.length > 1) duplicates.push({ url, sitemaps: repeated });
      else mediaListings++;
    }

    const details = {
      sitemapUrlCount: sitemapUrls.length,
      trackedUrlCount: urlSources.size,
      duplicateCount: duplicates.length,
      ...(mediaListings > 0 && { alsoInMediaSitemapCount: mediaListings }),
      duplicateUrls: duplicates.slice(0, MAX_LISTED),
    };

    if (duplicates.length > 0) {
      return warn(
        'crawl-sitemap-cross-duplicates',
        `${counted(duplicates.length, 'URL is', 'URLs are')} declared in more than one sitemap document`,
        {
          ...details,
          impact:
            'Overlapping sitemap declarations are harmless to crawlers but usually signal unclear sitemap ownership.',
          recommendation:
            'Assign each URL to a single sitemap so coverage reporting stays meaningful.',
        }
      );
    }

    return pass(
      'crawl-sitemap-cross-duplicates',
      `No URL is declared by more than one sitemap document (${urlSources.size} URLs tracked)`,
      details
    );
  },
});
