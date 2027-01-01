import type { AuditContext, SiteContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { sitemapUnread } from '../sitemap-text.js';
import { isRefusal, pageStatus, refusedToCrawl } from '../../site/groups.js';
import { landingKey } from '../../site/redirect-aliases.js';
import { checksCutShort } from '../../crawler/sitemap-checks.js';
import { crawledKeyOf, homeOf, onOwnHost, otherScheme, sitemapCheckOf } from '../../site/address-scheme.js';
import { counted, every } from '../count.js';

const MAX_LISTED = 10;

/** How many child sitemaps to list in the per-sitemap breakdown */
const MAX_SITEMAPS_LISTED = 20;

interface BucketEntry {
  url: string;
  statusCode: number;
}

/** The parts of a message that count something: one that counts nothing is left out */
const listed = (...parts: Array<[count: number, text: string]>): string[] => parts.filter(([count]) => count > 0).map(([, text]) => text);

/** What one sitemap URL answered, as far as this run knows */
type Reading =
  | { kind: 'ok' }
  | { kind: 'server-error' | 'client-error' | 'redirect'; status: number }
  /** The server turned the request down (401, 403, 429, bot protection): a visitor may get the page */
  | { kind: 'refused'; status: number }
  /** Fetched for content and got no page: timed out or kept rate-limited */
  | { kind: 'timed-out' }
  /** Only status-checked, and the check got no answer: could not verify */
  | { kind: 'not-verified' }
  /** Neither crawled nor checked */
  | { kind: 'not-reached' };

interface Analysis {
  serverErrors: BucketEntry[];
  clientErrors: BucketEntry[];
  redirects: BucketEntry[];
  timedOut: string[];
  refused: BucketEntry[];
  notVerified: string[];
  judged: number;
  notReached: number;
  /** Read at the address the crawl asks for, which has another scheme or form of the host than the one listed */
  otherForm: number;
  /** The addresses of those that differ in the host: `www.` or none */
  otherHost: number;
  /** Judged from a sitemap status check alone: the crawl never asked it */
  checkedOnly: number;
}

function byStatus(status: number): Reading {
  if (isRefusal(status)) return { kind: 'refused', status };
  if (status >= 500) return { kind: 'server-error', status };
  if (status >= 400) return { kind: 'client-error', status };
  if (status >= 300) return { kind: 'redirect', status };
  return { kind: 'ok' };
}

/**
 * Read one sitemap URL. The exact URL's first response comes first (the
 * crawl fetched or checked that very URL), so a listed `/a` that redirects
 * to the `/a/` the crawl audited reads as the redirect it is. Without one,
 * the crawled page under the same key stands in.
 *
 * A URL listed under another scheme than the crawl's (`http://` on an https
 * site), or on the other form of its host (`www.` or none), that was not asked
 * itself is read at the crawl's address.
 */
function readingOf(site: SiteContext, url: string): { reading: Reading; checkedOnly: boolean; underOther?: boolean } {
  const { reading, ...how } = answerOf(site, url);
  // What the crawl saw in the page's body says more than the status: a block page may come with a 400 or a 503
  if (reading.kind === 'client-error' || reading.kind === 'server-error') {
    const info = site.pages?.get(crawledKeyOf(site, url));
    if (info && refusedToCrawl(info)) return { reading: { kind: 'refused', status: reading.status }, ...how };
  }
  return { reading, ...how };
}

function answerOf(site: SiteContext, url: string): { reading: Reading; checkedOnly: boolean; underOther?: boolean } {
  const other = otherScheme(url);
  const own = site.formStatus?.get(url);
  const check = own ? undefined : sitemapCheckOf(site, url);
  const crawled = own ?? (check || other === undefined ? undefined : site.formStatus?.get(other));
  const observation = crawled ?? check?.answer;
  if (observation) {
    // Fetched for content: the crawl gave this URL its full retries
    const fetched = observation.finalStatus !== undefined;
    const reading: Reading =
      observation.rateLimited || observation.status === 0
        ? { kind: fetched ? 'timed-out' : 'not-verified' }
        : byStatus(observation.status);
    return { reading, checkedOnly: crawled === undefined, underOther: !own && check?.asked !== url };
  }
  const key = crawledKeyOf(site, url);
  const underOther = key !== site.normalize(url);
  // The record of a URL that redirects holds the page it leads to: what it answered itself says more
  const hop = landingKey(site, key) !== key ? site.formStatus?.get(key) : undefined;
  if (hop && hop.status >= 300 && hop.status < 400) return { reading: byStatus(hop.status), checkedOnly: false, underOther };
  const info = site.pages?.get(key);
  if (!info) return { reading: { kind: 'not-reached' }, checkedOnly: false };
  const status = pageStatus(info);
  return { reading: status === null ? { kind: 'timed-out' } : byStatus(status), checkedOnly: false, underOther };
}

/** Whether a sitemap URL answers with a redirect: this rule's finding, whatever the page it leads to says */
export function sitemapUrlRedirects(site: SiteContext, url: string): boolean {
  const key = crawledKeyOf(site, url);
  return readingOf(site, url).reading.kind === 'redirect' || landingKey(site, key) !== key;
}

/** One analysis per crawl: every page of it reads the same sitemap */
const analyses = new WeakMap<SiteContext, { sitemapUrls: string[]; analysis: Promise<Analysis> }>();

function analyze(site: SiteContext, sitemapUrls: string[], urls: AuditContext['urls']): Promise<Analysis> {
  const cached = analyses.get(site);
  if (cached && cached.sitemapUrls === sitemapUrls) return cached.analysis;
  const analysis = readAll(site, sitemapUrls, urls);
  analyses.set(site, { sitemapUrls, analysis });
  return analysis;
}

/**
 * What the run's link checks learned about a listed URL the crawl neither
 * fetched nor picked for a status check. Asks nothing.
 */
async function learnedElsewhere(urls: AuditContext['urls'], url: string): Promise<Reading | undefined> {
  const first = (await urls?.known(url))?.first;
  return first && first.status > 0 && !first.rateLimited ? byStatus(first.status) : undefined;
}

async function readAll(site: SiteContext, sitemapUrls: string[], urls: AuditContext['urls']): Promise<Analysis> {
  const analysis: Analysis = {
    serverErrors: [],
    clientErrors: [],
    redirects: [],
    timedOut: [],
    refused: [],
    notVerified: [],
    judged: 0,
    notReached: 0,
    otherForm: 0,
    otherHost: 0,
    checkedOnly: 0,
  };
  for (const url of new Set(sitemapUrls)) {
    const { reading: own, checkedOnly, underOther } = readingOf(site, url);
    const reading = own.kind === 'not-reached' ? ((await learnedElsewhere(urls, url)) ?? own) : own;
    if (reading.kind === 'not-reached') {
      analysis.notReached++;
      continue;
    }
    if (reading.kind === 'refused') {
      analysis.refused.push({ url, statusCode: reading.status });
      continue;
    }
    if (reading.kind === 'not-verified') {
      analysis.notVerified.push(url);
      continue;
    }
    if (reading.kind === 'timed-out') analysis.timedOut.push(url);
    else if (reading.kind === 'server-error') analysis.serverErrors.push({ url, statusCode: reading.status });
    else if (reading.kind === 'client-error') analysis.clientErrors.push({ url, statusCode: reading.status });
    else if (reading.kind === 'redirect') analysis.redirects.push({ url, statusCode: reading.status });
    analysis.judged++;
    if (checkedOnly) analysis.checkedOnly++;
    if (underOther) {
      analysis.otherForm++;
      if (onOwnHost(url, homeOf(site)) !== url) analysis.otherHost++;
    }
  }
  return analysis;
}

/**
 * Each listed URL is read from what the run learned about that exact URL:
 * the crawl's own fetch, or the status check a crawl makes of sitemap URLs it
 * did not reach (`check_sitemap_urls`, up to 500 or `max_pages`), or the check
 * of a link to it that another rule made. A URL that was none of them carries no reading; one whose check got no answer could not be
 * verified, and is never called broken. Nor is one that turned the request
 * down (401, 403, 429 or a bot protection page): it is counted beside the
 * others and says nothing about the page a visitor gets.
 *
 * 4xx and 5xx fail outright. Redirects (3xx) warn: the target may still be
 * fine, but the sitemap should name the final URL. A timeout says nothing
 * about the sitemap: it is counted, and alone it is no reading. When the time
 * limit, or a host the crawl gave up on, stopped the checks short of the cap
 * and nothing failed, the rule says it could not verify rather than speak for
 * URLs nobody asked. When no listed URL is one the crawl would request, there
 * is nothing to read.
 */
export const sitemapNon200Rule = defineRule({
  id: 'crawl-sitemap-non-200',
  name: 'Non-200 URLs in Sitemap',
  description:
    'Reads the status of sitemap URLs the crawl fetched or checked; fails on 4xx/5xx, warns on 3xx URLs',
  category: 'crawl',
  weight: 10,
  run: async (context: AuditContext) => {
    const site = context.site;
    const sitemapUrls = context.sitemapUrls;

    if (!site || !site.pages) {
      return notMeasured(
        'crawl-sitemap-non-200',
        'Per-page crawl data needs a multi-page crawl - run with --crawl to build it', undefined, 'needs-crawl'
      );
    }

    if (!sitemapUrls || sitemapUrls.length === 0) {
      const unread = sitemapUnread('crawl-sitemap-non-200', context);
      if (unread) return unread;
      return notMeasured(
        'crawl-sitemap-non-200',
        'No sitemap URLs available to cross-reference against crawled status codes'
      );
    }

    const a = await analyze(site, sitemapUrls, context.urls);
    const checks = site.sitemapChecks;
    // What an address listed in another form answers itself was not asked
    const [listedAs, readAt] = /^http:/i.test(site.origin ?? site.entryUrl) ? ['https://', 'http://'] : ['http://', 'https://'];
    const [listedForm, readForm] = a.otherHost > 0 ? ['', `${new URL(homeOf(site)).origin}/`] : [`${listedAs} `, readAt];
    const schemeNote =
      a.otherForm > 0 ? `; ${counted(a.otherForm, `listed ${listedForm}address was`, `listed ${listedForm}addresses were`)} read at ${a.otherForm === 1 ? 'its' : 'their'} ${readForm} address` : '';
    const refusedStatuses = [...new Set(a.refused.map(({ statusCode }) => statusCode))].sort((x, y) => x - y).join(', ');
    const refusedText = `${counted(a.refused.length, 'sitemap URL')} refused the crawl (HTTP ${refusedStatuses}) and could not be verified`;
    // What the numbers of a finding do not cover
    const notCovered = [
      a.refused.length > 0 ? `; ${refusedText}` : '',
      a.notReached > 0 ? `; ${counted(a.notReached, 'more listed URL was', 'more listed URLs were')} neither crawled nor checked` : '',
    ].join('');
    const details = {
      sitemapUrlCount: sitemapUrls.length,
      checkedCount: a.judged,
      notCrawledCount: a.notReached,
      serverErrorCount: a.serverErrors.length,
      clientErrorCount: a.clientErrors.length,
      refusedCount: a.refused.length,
      forbiddenCount: a.refused.filter((e) => e.statusCode === 403).length,
      redirectCount: a.redirects.length,
      timedOutCount: a.timedOut.length,
      ...(a.otherForm > 0 && { readUnderCrawlScheme: a.otherForm }),
      notVerifiedCount: a.notVerified.length,
      serverErrors: a.serverErrors.slice(0, MAX_LISTED),
      clientErrors: a.clientErrors.slice(0, MAX_LISTED),
      redirects: a.redirects.slice(0, MAX_LISTED),
      refusedUrls: a.refused.slice(0, MAX_LISTED),
      timedOutUrls: a.timedOut.slice(0, MAX_LISTED),
      notVerifiedUrls: a.notVerified.slice(0, MAX_LISTED),
      ...(checks && {
        sitemapChecks: {
          enabled: checks.enabled,
          eligible: checks.eligible,
          cap: checks.cap,
          checked: checks.checked,
          notChecked: checks.notChecked,
          givenUp: checks.givenUp ?? 0,
          judgedByCheckOnly: a.checkedOnly,
          perSitemap: checks.perSitemap.slice(0, MAX_SITEMAPS_LISTED),
          unreadSitemaps: checks.unread.slice(0, MAX_LISTED),
        },
      }),
    };

    if (a.serverErrors.length > 0 || a.clientErrors.length > 0) {
      const total = a.serverErrors.length + a.clientErrors.length;
      return fail(
        'crawl-sitemap-non-200',
        `${counted(total, 'sitemap URL returns', 'sitemap URLs return')} an error status (${listed([a.serverErrors.length, `${a.serverErrors.length} 5xx`], [a.clientErrors.length, `${a.clientErrors.length} 4xx`]).join(', ')})${schemeNote}${notCovered}`,
        {
          ...details,
          impact:
            'Erroring URLs in the sitemap waste crawl budget and signal poor site quality to search engines.',
          recommendation:
            'Remove erroring URLs from the sitemap or fix the underlying responses.',
        }
      );
    }

    if (a.judged === 0) {
      if (checks && !checks.enabled) {
        return notMeasured(
          'crawl-sitemap-non-200',
          'No sitemap URL was crawled, and checking the others is turned off (check_sitemap_urls = false)',
          details,
          'not-requested'
        );
      }
      // Every listed URL is on another origin, or one the crawl's patterns or
      // robots.txt keep it from: there was nothing to ask
      if (checks?.enabled && checks.eligible === 0 && a.notVerified.length === 0) {
        return notMeasured(
          'crawl-sitemap-non-200',
          `None of the ${new Set(sitemapUrls).size} sitemap URLs is one this crawl requests (on its origin and allowed by its URL patterns and robots.txt)`,
          details,
          'not-applicable'
        );
      }
      return notMeasured(
        'crawl-sitemap-non-200',
        (checks && checksCutShort(checks)) ?? (a.refused.length > 0 ? refusedText : undefined) ?? 'No sitemap URL was crawled or answered a status check',
        details,
        'could-not-verify'
      );
    }

    // The time limit, or a host given up, cut the checks short: a pass or a
    // warning would speak for URLs nobody asked
    const cutShort = checks ? checksCutShort(checks) : null;
    if (cutShort) {
      const found = a.redirects.length + a.timedOut.length;
      return notMeasured(
        'crawl-sitemap-non-200',
        cutShort + (found > 0 ? `; among those read, ${listed([a.redirects.length, counted(a.redirects.length, 'redirects', 'redirect')], [a.timedOut.length, `${a.timedOut.length} timed out`]).join(' and ')}` : ''),
        details,
        'could-not-verify'
      );
    }

    // The site turned some of the requests down: the others say nothing for them
    if (a.redirects.length === 0 && a.refused.length > 0) {
      const read = a.judged - a.timedOut.length;
      return notMeasured(
        'crawl-sitemap-non-200',
        refusedText + (a.timedOut.length > 0 ? `, ${a.timedOut.length} timed out` : '') + (read > 0 ? `; the other ${read} read ${read === 1 ? 'returns' : 'return'} a success status` : '') + schemeNote,
        details,
        'could-not-verify'
      );
    }

    // Our own requests got no answer: nothing in the sitemap to change
    if (a.redirects.length === 0 && a.timedOut.length > 0) {
      return notMeasured(
        'crawl-sitemap-non-200',
        `${counted(a.timedOut.length, 'sitemap URL')} could not be fetched during the crawl (timed out or rate-limited); the other ${a.judged - a.timedOut.length} read ${a.judged - a.timedOut.length === 1 ? 'returns' : 'return'} a success status${schemeNote}`,
        details,
        'could-not-verify'
      );
    }

    if (a.redirects.length > 0) {
      return warn(
        'crawl-sitemap-non-200',
        listed(
          [a.redirects.length, `${counted(a.redirects.length, 'sitemap URL redirects', 'sitemap URLs redirect')} (3xx)`],
          [a.timedOut.length, `${a.timedOut.length} could not be fetched during the crawl (timed out or rate-limited)`]
        ).join(' and ') + schemeNote + notCovered,
        {
          ...details,
          impact:
            'Sitemaps should list final destination URLs; redirects and timeouts waste crawl budget.',
          recommendation:
            `Replace redirected URLs with their final targets${a.timedOut.length > 0 ? ', and find out why the others gave no answer' : ''}`,
        }
      );
    }

    return pass(
      'crawl-sitemap-non-200',
      `${every(a.judged, 'sitemap URL')} the crawl fetched or checked ${a.judged === 1 ? 'returns' : 'return'} a success status${schemeNote}${notCovered}`,
      details
    );
  },
});
