import type { AuditContext, SiteContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { sitemapUnread } from '../sitemap-text.js';
import { pageOutcome } from '../../site/groups.js';
import { landingKey } from '../../site/redirect-aliases.js';
import { crawledKeyOf, homeOf, siteAddress, sitemapCheckOf } from '../../site/address-scheme.js';
import { describeSitemapGaps, isSitemapFile } from '../../crawler/sitemap.js';
import { counted } from '../count.js';
import { MAX_UNREAD_SHARE, unreadPages } from './unread-pages.js';

interface OrphanAnalysis {
  reachedCount: number;
  sitemapCount: number;
  orphanUrls: string[];
  /** Unlinked too, but the crawl got an error there: nothing to link to */
  deadCount: number;
  /** On hosts this crawl did not read, so what links to them is not known */
  outsideCount: number;
  /** Other sitemap files listed as if they were pages: nobody links to one */
  fileCount: number;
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
function analyse(site: SiteContext, sitemapUrls: string[], isInternalHost: AuditContext['isInternalHost']): OrphanAnalysis {
  const cached = analyses.get(site);
  if (cached && cached.sitemapUrls === sitemapUrls) return cached.analysis;

  // Pages the crawl fetched because the sitemap lists them are not reached by
  // that, and neither is what only they link to
  const { unreached } = site;
  const reached = new Set<string>([site.entryUrl]);
  for (const [key, linkers] of site.inboundLinksByUrl) if (!unreached || [...linkers].some((from) => !unreached.has(from))) reached.add(key);
  for (const key of site.pages?.keys() ?? []) if (!unreached?.has(key)) reached.add(key);

  // A link to https://www.… reaches the page a sitemap lists as http://… or without www.
  const home = homeOf(site);
  const reachedAddresses = new Set([...reached].map((url) => siteAddress(url, home)));
  /** Address → the URL as the sitemap has it */
  const listed = new Map<string, string>();
  const outside = new Set<string>();
  const homeHost = new URL(home).hostname;
  const files = new Set<string>();
  for (const url of sitemapUrls) {
    if (isSitemapFile(url)) {
      files.add(url);
      continue;
    }
    try {
      const key = site.normalize(url);
      const address = siteAddress(key, home);
      const { hostname, host } = new URL(address);
      if (hostname !== homeHost && !isInternalHost?.(host)) outside.add(address);
      else if (!listed.has(address)) listed.set(address, key);
    } catch {
      // A malformed sitemap URL is sitemap-valid's finding, not an orphan
    }
  }
  // The links may go to the address a listed one redirects to; that it does is crawl-sitemap-non-200's finding
  const leadsToReached = (url: string): boolean => {
    const key = crawledKeyOf(site, url);
    const location = (site.formStatus?.get(url) ?? sitemapCheckOf(site, url)?.answer)?.location;
    return [landingKey(site, key), ...(location === undefined ? [] : [landingKey(site, location)])].some((target) => target !== key && reachedAddresses.has(siteAddress(target, home)));
  };
  const unlinked = [...listed].filter(([address, url]) => !reachedAddresses.has(address) && !leadsToReached(url)).map(([, url]) => url);
  const orphanUrls = unlinked.filter((url) => {
    const info = site.pages?.get(crawledKeyOf(site, url));
    return !info || pageOutcome(info) !== 'error';
  });
  const analysis = { reachedCount: reached.size, sitemapCount: listed.size, orphanUrls, deadCount: unlinked.length - orphanUrls.length, outsideCount: outside.size, fileCount: files.size };
  analyses.set(site, { sitemapUrls, analysis });
  return analysis;
}

/**
 * Rule: Sitemap Orphan URLs
 *
 * Detects sitemap URLs that no page reached by links links to. A page the crawl
 * knows from the sitemap or an hreflang link alone may well link to one.
 * Orphan URLs in a sitemap may indicate pages that lack internal linking,
 * which reduces their discoverability and crawl priority.
 *
 * A crawl that stopped before it read the pages it found lists them as
 * advisory; a crawl that read (nearly) all of them scores them.
 */
export const sitemapOrphanUrlsRule = defineRule({
  id: 'crawl-sitemap-orphan-urls',
  name: 'Sitemap Orphan URLs',
  description: 'Checks if sitemap contains URLs that no page reached by links from the start page links to',
  category: 'crawl',
  weight: 7,
  run: async (context: AuditContext) => {
    // Without a crawl there are no crawled pages' links to compare against
    if (!context.site) {
      return notMeasured('crawl-sitemap-orphan-urls', 'Orphan detection needs the links of crawled pages - run with --crawl to build them', undefined, 'needs-crawl');
    }

    const sitemapUrls = context.sitemapUrls ?? [];
    if (sitemapUrls.length === 0) {
      const unread = sitemapUnread('crawl-sitemap-orphan-urls', context);
      if (unread) return unread;
      return pass('crawl-sitemap-orphan-urls', 'No sitemap URLs available for orphan detection', {
        sitemapUrlCount: 0,
      });
    }

    const { reachedCount, sitemapCount, orphanUrls, deadCount, outsideCount, fileCount } = analyse(context.site, sitemapUrls, context.isInternalHost);
    // A partial sitemap can still show real orphans; it cannot show there are none
    const partial = context.sitemapComplete === false ? describeSitemapGaps(context.sitemapGaps ?? []) : '';
    const details = {
      crawledUrlCount: reachedCount,
      sitemapUrlCount: sitemapCount,
      orphanCount: orphanUrls.length,
      orphanUrls: orphanUrls.slice(0, 10),
      ...(deadCount > 0 && { unlinkedErrorUrls: deadCount }),
      ...(outsideCount > 0 && { outsideCrawlCount: outsideCount }),
      ...(fileCount > 0 && { sitemapFilesListed: fileCount }),
      ...(partial && { sitemapIncomplete: partial }),
    };
    if (sitemapCount === 0) {
      return notMeasured(
        'crawl-sitemap-orphan-urls',
        outsideCount > 0
          ? `All ${counted(outsideCount, 'sitemap URL')} ${outsideCount === 1 ? 'is' : 'are'} on hosts this crawl did not read, so what links to them is not known`
          : fileCount > 0
            ? `The sitemap lists no page, only ${counted(fileCount, 'other sitemap file')}; files are listed in a <sitemapindex>, not as pages in a <urlset>`
            : 'The sitemap lists no address that can be read',
        details,
        'not-compared'
      );
    }
    const outsideText = outsideCount > 0 ? `; ${counted(outsideCount, 'more is', 'more are')} on hosts this crawl did not read` : '';

    // A crawl that left linked pages unread cannot prove a URL unlinked: the
    // link may be on one of them. The list is still worth reading, so it is
    // reported, and only its effect on the score is held back
    const unread = unreadPages(context, context.site);
    // A site of many countries lists them file by file: the few files read can
    // all be of a country this crawl never entered
    if (partial && orphanUrls.length === sitemapCount && unread > reachedCount * MAX_UNREAD_SHARE) {
      return notMeasured(
        'crawl-sitemap-orphan-urls',
        `None of the ${sitemapCount} URLs in the sitemap files read is linked from the ${context.site.pageCount} pages read, and neither the sitemaps (${partial}) nor the site were read in full: they are different parts of it, and cannot be compared`,
        { ...details, unreadPages: unread },
        'could-not-verify'
      );
    }
    if (orphanUrls.length > 0 && unread > reachedCount * MAX_UNREAD_SHARE) {
      return {
        ...warn(
          'crawl-sitemap-orphan-urls',
          `${counted(orphanUrls.length, 'sitemap URL is', 'sitemap URLs are')} not linked from the ${context.site.pageCount} pages read so far; ${unread} linked pages were not read and may link to ${orphanUrls.length === 1 ? 'it' : 'them'}, so this does not count against the score until a larger crawl confirms it${outsideText}`,
          { ...details, unreadPages: unread }
        ),
        advisory: true,
      };
    }

    if (orphanUrls.length > 0) {
      const orphanPercent = ((orphanUrls.length / sitemapCount) * 100).toFixed(1);
      return warn(
        'crawl-sitemap-orphan-urls',
        `${counted(orphanUrls.length, 'sitemap URL')} (${orphanPercent}%) ${orphanUrls.length === 1 ? 'is' : 'are'} not linked from any page the start page leads to, by links or by hreflang` +
          (partial ? `; the sitemap was read in part (${partial}), so there may be more` : '') +
          outsideText,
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
        ? `All sitemap URLs that answer are linked from crawled pages; ${deadCount} more answered an error (see crawl-sitemap-non-200)${outsideText}`
        : `All ${sitemapCount} sitemap URLs are linked from crawled pages${outsideText}`,
      details
    );
  },
});
