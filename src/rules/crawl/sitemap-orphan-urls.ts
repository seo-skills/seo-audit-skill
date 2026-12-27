import type { AuditContext, SiteContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { pageOutcome } from '../../site/groups.js';
import { judgeAgainstRobots, onOrigin, robotsSnapshotOf, type RobotsSnapshot } from '../../crawler/robots.js';
import { getUserAgent } from '../../crawler/user-agent.js';
import { describeSitemapGaps } from '../../crawler/sitemap.js';
import { counted } from '../count.js';

interface OrphanAnalysis {
  reachedCount: number;
  sitemapCount: number;
  orphanUrls: string[];
  /** Unlinked too, but the crawl got an error there: nothing to link to */
  deadCount: number;
}

/**
 * One analysis per crawl, whichever page asks: the answer is site-wide.
 * Keyed by the site and its sitemap list, and dropped with them.
 */
const analyses = new WeakMap<SiteContext, { sitemapUrls: string[]; analysis: OrphanAnalysis }>();

/**
 * Sitemap URLs that no page the links lead to links to, whether or not the
 * crawl fetched them because the sitemap lists them. Computed over the whole crawl, so every page reports the same
 * answer: it used to grow page by page, and the first page of a crawl saw
 * almost every sitemap URL as an orphan.
 */
function analyse(site: SiteContext, sitemapUrls: string[]): OrphanAnalysis {
  const cached = analyses.get(site);
  if (cached && cached.sitemapUrls === sitemapUrls) return cached.analysis;

  // Pages the crawl fetched because the sitemap lists them are not reached by
  // that, and neither is what only they link to
  const { unreached } = site;
  const reached = new Set<string>([site.entryUrl]);
  for (const [key, linkers] of site.inboundLinksByUrl) if (!unreached || [...linkers].some((from) => !unreached.has(from))) reached.add(key);
  for (const key of site.pages?.keys() ?? []) if (!unreached?.has(key)) reached.add(key);

  const listed = new Set<string>();
  for (const url of sitemapUrls) {
    try {
      listed.add(site.normalize(url));
    } catch {
      // A malformed sitemap URL is sitemap-valid's finding, not an orphan
    }
  }
  const unlinked = [...listed].filter((url) => !reached.has(url));
  const orphanUrls = unlinked.filter((url) => {
    const info = site.pages?.get(url);
    return !info || pageOutcome(info) !== 'error';
  });
  const analysis = { reachedCount: reached.size, sitemapCount: listed.size, orphanUrls, deadCount: unlinked.length - orphanUrls.length };
  analyses.set(site, { sitemapUrls, analysis });
  return analysis;
}

/** Above this share of known URLs left unread, what looks like an orphan is reported without counting against the score */
const MAX_UNREAD_SHARE = 0.1;

/** Paths of files, which hold no links to other pages */
const FILE_PATH = /\.(?:pdf|docx?|xlsx?|pptx?|zip|rar|gz|dmg|exe|jpe?g|png|gif|svg|webp|avif|ico|mp[34]|webm|css|js|json|xml|txt|csv|ics)(?:\?|$)/i;

/** Per host's view of the crawl: what was left unread under the robots.txt it was asked about */
const unreadCounts = new WeakMap<SiteContext, { robots: RobotsSnapshot | undefined; unread: number }>();

/** Internal URLs that a crawled page links to and that the crawl did not fetch */
function unreadPages(context: AuditContext, site: SiteContext): number {
  const robots = robotsSnapshotOf(context);
  let known = unreadCounts.get(site);
  if (!known || known.robots !== robots) unreadCounts.set(site, (known = { robots, unread: countUnread(context, site, robots) }));
  return known.unread;
}

function countUnread(context: AuditContext, site: SiteContext, robots: RobotsSnapshot | undefined): number {
  if (!site.pages) return 0;
  // With several hosts in the crawl, this robots.txt speaks for one of them
  const governs = (url: string) => !context.isInternalHost || robots === undefined || onOrigin(url, robots.origin);
  const blocked = (url: string) => robots !== undefined && governs(url) && !judgeAgainstRobots(robots, url, getUserAgent()).allowed;
  let unread = 0;
  for (const [key, linkers] of site.inboundLinksByUrl) {
    // Found on a sitemap page alone: no link of the crawl proper was left unread
    if (site.unreached && [...linkers].every((from) => site.unreached!.has(from))) continue;
    if (site.pages.has(key) || site.redirectTargetByUrl?.has(key)) continue;
    // A file holds no links to follow, and a page robots.txt keeps the crawl
    // from is never read, however large the crawl
    if (FILE_PATH.test(key) || blocked(key)) continue;
    unread++;
  }
  return unread;
}

/**
 * Rule: Sitemap Orphan URLs
 *
 * Detects sitemap URLs that are not linked from any crawled page.
 * Orphan URLs in a sitemap may indicate pages that lack internal linking,
 * which reduces their discoverability and crawl priority.
 *
 * A crawl that stopped before it read the pages it found lists them as
 * advisory; a crawl that read (nearly) all of them scores them.
 */
export const sitemapOrphanUrlsRule = defineRule({
  id: 'crawl-sitemap-orphan-urls',
  name: 'Sitemap Orphan URLs',
  description: 'Checks if sitemap contains URLs not linked from any crawled page',
  category: 'crawl',
  weight: 7,
  run: async (context: AuditContext) => {
    // Without a crawl there are no crawled pages' links to compare against
    if (!context.site) {
      return notMeasured('crawl-sitemap-orphan-urls', 'Orphan detection needs the links of crawled pages - run with --crawl to build them', undefined, 'needs-crawl');
    }

    const sitemapUrls = context.sitemapUrls ?? [];
    if (sitemapUrls.length === 0) {
      return pass('crawl-sitemap-orphan-urls', 'No sitemap URLs available for orphan detection', {
        sitemapUrlCount: 0,
      });
    }

    const { reachedCount, sitemapCount, orphanUrls, deadCount } = analyse(context.site, sitemapUrls);
    // A partial sitemap can still show real orphans; it cannot show there are none
    const partial = context.sitemapComplete === false ? describeSitemapGaps(context.sitemapGaps ?? []) : '';
    const details = {
      crawledUrlCount: reachedCount,
      sitemapUrlCount: sitemapCount,
      orphanCount: orphanUrls.length,
      orphanUrls: orphanUrls.slice(0, 10),
      ...(deadCount > 0 && { unlinkedErrorUrls: deadCount }),
      ...(partial && { sitemapIncomplete: partial }),
    };

    // A crawl that left linked pages unread cannot prove a URL unlinked: the
    // link may be on one of them. The list is still worth reading, so it is
    // reported, and only its effect on the score is held back
    const unread = unreadPages(context, context.site);
    if (orphanUrls.length > 0 && unread > reachedCount * MAX_UNREAD_SHARE) {
      return {
        ...warn(
          'crawl-sitemap-orphan-urls',
          `${counted(orphanUrls.length, 'sitemap URL is', 'sitemap URLs are')} not linked from the ${context.site.pageCount} pages read so far; ${unread} linked pages were not read and may link to ${orphanUrls.length === 1 ? 'it' : 'them'}, so this does not count against the score until a larger crawl confirms it`,
          { ...details, unreadPages: unread }
        ),
        advisory: true,
      };
    }

    if (orphanUrls.length > 0) {
      const orphanPercent = ((orphanUrls.length / sitemapCount) * 100).toFixed(1);
      return warn(
        'crawl-sitemap-orphan-urls',
        `${counted(orphanUrls.length, 'sitemap URL')} (${orphanPercent}%) ${orphanUrls.length === 1 ? 'is' : 'are'} not linked from any crawled page` +
          (partial ? `; the sitemap was read in part (${partial}), so there may be more` : ''),
        {
          ...details,
          impact: 'Orphan pages lack internal links, reducing discoverability and crawl priority',
          recommendation: 'Add internal links to orphan pages or remove them from the sitemap if obsolete',
        }
      );
    }

    if (partial) {
      return notMeasured(
        'crawl-sitemap-orphan-urls',
        `The sitemap could not be read in full (${partial}), so it cannot be said that no sitemap URL is an orphan`,
        details,
        'could-not-verify'
      );
    }

    return pass(
      'crawl-sitemap-orphan-urls',
      deadCount > 0
        ? `All sitemap URLs that answer are linked from crawled pages; ${deadCount} more answered an error (see crawl-sitemap-non-200)`
        : `All ${sitemapCount} sitemap URLs are linked from crawled pages`,
      details
    );
  },
});
