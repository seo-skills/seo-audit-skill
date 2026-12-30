import { oncePerList } from '../../site/groups.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { sitemapUnread } from '../sitemap-text.js';
import { judgeRobotsTargets, robotsSnapshotOf, STAGING_NOT_APPLICABLE, TARGET_AGENT } from '../../crawler/robots.js';
import { counted } from '../count.js';

const MAX_LISTED = 10;

/** The sitemap's URLs against one robots.txt, once for all the pages that read both */
const judgeSitemap = oncePerList((sitemapUrls: string[], robotsTxt: ReturnType<typeof robotsSnapshotOf>) =>
  judgeRobotsTargets({ url: '', ...(robotsTxt && { robotsTxt }) }, sitemapUrls, TARGET_AGENT)
);

export const sitemapDisallowedRule = defineRule({
  id: 'crawl-sitemap-disallowed',
  name: 'Disallowed URLs in Sitemap',
  description:
    'Flags sitemap URLs that robots.txt disallows, a direct contradiction of crawl signals',
  category: 'crawl',
  weight: 7,
  run: (context: AuditContext) => {
    const site = context.site;
    const pages = site?.pages;
    const sitemapUrls = context.sitemapUrls;

    if (!site || !pages) {
      return notMeasured(
        'crawl-sitemap-disallowed',
        'Per-page crawl data needs a multi-page crawl - run with --crawl to build it', undefined, 'needs-crawl'
      );
    }

    if (!sitemapUrls || sitemapUrls.length === 0) {
      const unread = sitemapUnread('crawl-sitemap-disallowed', context);
      if (unread) return unread;
      return notMeasured(
        'crawl-sitemap-disallowed',
        'No sitemap URLs available to cross-reference against robots.txt'
      );
    }

    if (context.staging) {
      return notMeasured('crawl-sitemap-disallowed', STAGING_NOT_APPLICABLE, undefined, 'not-applicable');
    }

    // Every sitemap URL is judged against robots.txt as Googlebot reads it,
    // crawled or not: a disallowed URL is exactly the one the crawl never
    // fetched, so the crawl's records cannot show it
    const robots = judgeSitemap(sitemapUrls, robotsSnapshotOf(context));
    if (robots.kind === 'unverified') {
      return notMeasured('crawl-sitemap-disallowed', robots.message, undefined, 'could-not-verify');
    }
    if (robots.kind === 'judged') {
      const judgedDetails = {
        sitemapUrlCount: sitemapUrls.length,
        checkedCount: robots.judged,
        otherOriginCount: robots.skipped,
        disallowedCount: robots.blocked.length,
        disallowedUrls: robots.blocked.slice(0, MAX_LISTED).map((entry) => entry.url),
        disallowedBy: robots.blocked.slice(0, MAX_LISTED).map((entry) => entry.pattern),
      };
      if (robots.judged === 0) {
        return notMeasured(
          'crawl-sitemap-disallowed',
          "No sitemap URL is on this site's origin, so its robots.txt governs none of them",
          judgedDetails,
          'not-applicable'
        );
      }
      if (robots.blocked.length > 0) {
        return fail(
          'crawl-sitemap-disallowed',
          `${counted(robots.blocked.length, 'sitemap URL is', 'sitemap URLs are')} disallowed by robots.txt`,
          {
            ...judgedDetails,
            impact:
              'Disallowed pages cannot be crawled, so search engines may index them blind or drop them; either way the sitemap entry contradicts robots.txt.',
            recommendation:
              'Remove the URLs from the sitemap or allow them in robots.txt - whichever reflects intent.',
          }
        );
      }
      return pass(
        'crawl-sitemap-disallowed',
        `No sitemap URLs are disallowed by robots.txt (${robots.judged} checked)`,
        judgedDetails
      );
    }

    // No robots.txt reading on this page (a context built by hand): the
    // crawl's own records are all there is
    const disallowedUrls: string[] = [];
    let checked = 0;
    let notCrawled = 0;

    for (const url of sitemapUrls) {
      const info = pages.get(site.normalize(url));
      if (!info) {
        notCrawled++;
        continue;
      }
      checked++;
      if (info.disallowed) {
        disallowedUrls.push(url);
      }
    }

    const details = {
      sitemapUrlCount: sitemapUrls.length,
      checkedCount: checked,
      notCrawledCount: notCrawled,
      disallowedCount: disallowedUrls.length,
      disallowedUrls: disallowedUrls.slice(0, MAX_LISTED),
    };

    if (disallowedUrls.length > 0) {
      return fail(
        'crawl-sitemap-disallowed',
        `${counted(disallowedUrls.length, 'sitemap URL is', 'sitemap URLs are')} disallowed by robots.txt`,
        {
          ...details,
          impact:
            'Disallowed pages cannot be crawled, so search engines may index them blind or drop them; either way the sitemap entry contradicts robots.txt.',
          recommendation:
            'Remove the URLs from the sitemap or allow them in robots.txt - whichever reflects intent.',
        }
      );
    }

    const anyDisallowed = [...pages.values()].some((p) => p.disallowed);
    if (!anyDisallowed && !context.robotsTxtContent) {
      return notMeasured(
        'crawl-sitemap-disallowed',
        'robots.txt was not fetched, so disallow status of sitemap URLs is unknown',
        details
      );
    }

    return pass(
      'crawl-sitemap-disallowed',
      `No sitemap URLs are disallowed by robots.txt (${checked} checked)`,
      details
    );
  },
});
