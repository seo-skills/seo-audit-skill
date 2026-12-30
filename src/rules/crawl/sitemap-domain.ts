import { oncePerList } from '../../site/groups.js';
import type { AuditContext, SitemapEntry } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { readSitemap, sitemapUnread } from '../sitemap-text.js';
import { describeSitemapGaps } from '../../crawler/sitemap.js';
import { bareHost, registrableDomain } from '../../crawler/scope.js';
import { readRobotsTxt, robotsTxtUrlOf, siteOriginOf } from '../../crawler/robots.js';
import { notToldFromLoopback } from '../loopback.js';
import { onOwnHost, siteAddress } from '../../site/address-scheme.js';
import { observationFor } from '../../site/first-hops.js';
import { urlServiceFor } from '../../net/url-service.js';
import { rethrowIfAborted } from '../../shared/errors.js';
import { counted } from '../count.js';

/**
 * Get hostname from URL
 */
function getHostname(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

const MAX_LISTED = 10;

/**
 * Whether an address lost the slash after the site's own host:
 * `https://www.example.comstore-list`. No top-level domain in Latin letters
 * holds a hyphen or a digit, so `example.community` is not taken for one, nor
 * `example.com-shop.test`, which has a domain of its own.
 */
function lacksSlash(hostname: string, own: string): boolean {
  const host = bareHost(hostname);
  const home = bareHost(own);
  return host.startsWith(home) && /^[a-z0-9]*[-\d][a-z0-9-]*$/.test(host.slice(home.length));
}

type NamedHosts = Map<string, { count: number; first: Array<{ url: string; at: number }> }>;

/** The hosts already read for a list of addresses, by the site's own host */
const readFor = oncePerList((_: string[], __: Map<string, string[]> | undefined) => new Map<string, { others: NamedHosts; besideCount: number }>());

/**
 * The hosts a site's sitemaps name, each with how many URLs and the first of
 * them, once for all the pages of a run. Left out and only counted is what
 * stands there rightly beside the site's own host: a file on
 * `music.example.com` lists the pages of that host, and an entry that gives a
 * page of this site as one of its language versions belongs to the set. Only
 * hosts of the site's own domain have such files.
 */
function hostsOf(context: AuditContext, sitemapUrls: string[], home: string): { others: NamedHosts; besideCount: number } {
  const byHome = readFor(sitemapUrls, context.sitemapUrlSources);
  const known = byHome.get(home);
  if (known) return known;

  const domain = registrableDomain(home);
  const own = bareHost(home);
  const entries: SitemapEntry[] | undefined = context.sitemapEntries?.length === sitemapUrls.length ? context.sitemapEntries : undefined;
  const hostOf = (url: string): string => bareHost(getHostname(url) ?? '');
  const standsThereRightly = (url: string, at: number, hostname: string): boolean => {
    const host = bareHost(hostname);
    if (host === own) return false;
    if (domain !== null && registrableDomain(hostname) === domain && (context.sitemapUrlSources?.get(url) ?? []).some((file) => hostOf(file) === host)) return true;
    return (entries?.[at]?.alternates ?? []).some(({ href }) => hostOf(href) === own);
  };

  const others: NamedHosts = new Map();
  let besideCount = 0;
  sitemapUrls.forEach((url, at) => {
    const hostname = getHostname(url);
    if (!hostname) return;
    if (standsThereRightly(url, at, hostname)) {
      besideCount++;
      return;
    }
    let host = others.get(hostname);
    if (!host) others.set(hostname, (host = { count: 0, first: [] }));
    if (++host.count <= MAX_LISTED) host.first.push({ url, at });
  });
  const named = { others, besideCount };
  byHome.set(home, named);
  return named;
}

/** The addresses a sitemap lists on the other form of the site's host, with or without `www.`, once for all the pages of a run */
const twinHostOf = oncePerList((sitemapUrls: string[], origin: string) => {
  const found = { count: 0, first: [] as string[] };
  for (const url of sitemapUrls) {
    if (onOwnHost(url, origin) !== url && ++found.count <= MAX_LISTED) found.first.push(url);
  }
  return found;
});

/** Addresses asked before the other form of the host is taken for one that does not redirect: a listed page may be gone */
const MAX_ASKED = 3;

/** Whether addresses on the other form of the site's host lead to the site's own. The run's service asks each once */
async function leadToOwnHost(context: AuditContext, urls: string[], origin: string): Promise<boolean> {
  const { protocol, hostname } = new URL(origin);
  for (const listed of urls.slice(0, MAX_ASKED)) {
    // Under the site's scheme: `http://` may lead to `https://` on the same host first
    const url = listed.replace(/^https?:/i, protocol);
    try {
      const { status, location } = observationFor(context.site, url) ?? (await urlServiceFor(context).firstHop(url, context.signal));
      if (status >= 300 && status < 400 && location !== undefined && getHostname(location) === hostname) return true;
    } catch (error) {
      rethrowIfAborted(error, context.signal);
    }
  }
  return false;
}

/** The http:// addresses of an https site that its sitemap lists, once for all the pages of a run */
const plainHttpOf = oncePerList((sitemapUrls: string[], origin: string) => {
  const found = { count: 0, first: [] as string[] };
  if (!origin.startsWith('https:')) return found;
  for (const url of sitemapUrls) {
    if (!/^http:/i.test(url) || !URL.canParse(url) || new URL(siteAddress(url, origin)).origin !== origin) continue;
    if (++found.count <= MAX_LISTED) found.first.push(url);
  }
  return found;
});

/**
 * Extracts sitemap URLs from robots.txt content
 */
function extractSitemapUrlsFromRobotsTxt(content: string): string[] {
  const sitemapUrls: string[] = [];
  const lines = content.split('\n');

  for (const line of lines) {
    const trimmed = line.trim().toLowerCase();
    if (trimmed.startsWith('sitemap:')) {
      const url = line.substring(line.indexOf(':') + 1).trim();
      if (url) {
        sitemapUrls.push(url);
      }
    }
  }

  return sitemapUrls;
}

/**
 * Extracts URLs from sitemap XML content
 */
function extractUrlsFromSitemap(content: string): string[] {
  const urls: string[] = [];

  // Match <loc>...</loc> tags
  const locRegex = /<loc>\s*([^<]+)\s*<\/loc>/gi;
  let match;

  while ((match = locRegex.exec(content)) !== null) {
    const url = match[1].trim();
    if (url) {
      urls.push(url);
    }
  }

  return urls;
}

/**
 * Check if sitemap is a sitemap index
 */
function isSitemapIndex(content: string): boolean {
  return /<sitemapindex[\s>]/i.test(content);
}

/**
 * Rule: Sitemap Domain Validation
 *
 * Validates that all URLs in the sitemap belong to the expected domain.
 * Search engines will ignore URLs that don't match the sitemap's domain. That is
 * the domain of the file that lists them: a site whose robots.txt also names the
 * sitemap of its subdomain lists that host's pages there rightly.
 * An https site whose sitemap lists its http:// addresses is warned here, once:
 * the checks that compare the sitemap with the crawl read the two as one. So is
 * a site on `www.example.com` whose sitemap lists `example.com`, or the other
 * way round, when the listed host redirects to the site's. Where both hosts
 * serve the pages, technical-www-redirect reports it.
 */
export const sitemapDomainRule = defineRule({
  id: 'crawl-sitemap-domain',
  name: 'Sitemap Domain Validation',
  description: 'Flags sitemap entries whose host differs from the audited site, http:// entries of an https site, and entries on the www. or bare host that redirects to it',
  category: 'crawl',
  weight: 15,
  run: async (context: AuditContext) => {
    const baseUrl = siteOriginOf(context);
    const expectedHostname = getHostname(baseUrl);

    if (!expectedHostname) {
      return fail(
        'crawl-sitemap-domain',
        'Could not determine expected domain from URL',
        { url: context.url }
      );
    }

    // Also accept www and non-www variants
    const acceptableHostnames = new Set<string>();
    acceptableHostnames.add(expectedHostname);
    if (expectedHostname.startsWith('www.')) {
      acceptableHostnames.add(expectedHostname.substring(4));
    } else {
      acceptableHostnames.add('www.' + expectedHostname);
    }

    const sitemapUrl = `${baseUrl}/sitemap.xml`;
    const robotsTxtUrl = robotsTxtUrlOf(context);

    let sitemapUrls: string[];
    let isIndex: boolean;
    let fetchedSitemapUrl = sitemapUrl;

    if (context.sitemapContent !== undefined && context.sitemapUrls) {
      // The auditor already loaded every page URL, through any index. The
      // root alone would be the index, whose <loc>s are sitemap files, not
      // pages: "All 10 sitemap URLs" on developer.mozilla.org's 67,325.
      sitemapUrls = context.sitemapUrls;
      isIndex = context.sitemapIsIndex ?? false;
      fetchedSitemapUrl = context.sitemapContentUrl ?? context.sitemapDocuments?.[0]?.url ?? sitemapUrl;
    } else {
      // Try to fetch sitemap
      let sitemapContent: string | null = null;
      let broken = false;

      try {
        const reading = await readSitemap(context, sitemapUrl);
        sitemapContent = reading.xml;
        broken = reading.xml === null && reading.problem === 'broken-gzip';
      } catch {
        // Try from robots.txt
      }

      // If not found, try from robots.txt
      if (!sitemapContent) {
        try {
          const robotsResult = await readRobotsTxt(context);
          if (robotsResult.statusCode === 200) {
            const sitemapsInRobots = extractSitemapUrlsFromRobotsTxt(robotsResult.html);
            if (sitemapsInRobots.length > 0) {
              fetchedSitemapUrl = sitemapsInRobots[0];
              const reading = await readSitemap(context, fetchedSitemapUrl);
              sitemapContent = reading.xml;
              broken ||= reading.xml === null && reading.problem === 'broken-gzip';
            }
          }
        } catch {
          // Could not fetch
        }
      }

      if (!sitemapContent) {
        const checked = { checkedUrls: [sitemapUrl, robotsTxtUrl] };
        // No sitemap names no foreign host; that there is none is one finding, not two
        if (!broken) return notMeasured('crawl-sitemap-domain', 'No sitemap was found (technical-sitemap-exists reports it)', checked, 'not-applicable');
        return warn('crawl-sitemap-domain', 'The sitemap is a gzip file that cannot be unpacked, so its URLs were not checked', checked);
      }

      // Extract URLs from sitemap
      sitemapUrls = extractUrlsFromSitemap(sitemapContent);
      isIndex = isSitemapIndex(sitemapContent);
    }

    if (sitemapUrls.length === 0) {
      const gaps = context.sitemapGaps ?? [];
      if (gaps.length > 0) {
        const unanswered = sitemapUnread('crawl-sitemap-domain', context);
        if (unanswered) return unanswered;
        const why = `No page URL could be read from the sitemap: ${describeSitemapGaps(gaps)}`;
        const unreadable = { sitemapUrl: gaps.flatMap((gap) => ('url' in gap ? [gap.url] : []))[0] ?? fetchedSitemapUrl, isSitemapIndex: isIndex, gaps: gaps.slice(0, MAX_LISTED) };
        // A feed is a sitemap to search engines; that this audit does not read one is no fault of the site
        return gaps.every((gap) => gap.kind === 'feed' || gap.kind === 'unread')
          ? notMeasured('crawl-sitemap-domain', why, unreadable, 'could-not-verify')
          : warn('crawl-sitemap-domain', why, unreadable);
      }
      return warn(
        'crawl-sitemap-domain',
        isIndex ? 'Sitemap index contains no sitemap URLs' : 'Sitemap contains no page URLs',
        { sitemapUrl: fetchedSitemapUrl, isSitemapIndex: isIndex }
      );
    }

    // Check each URL's domain
    const { others, besideCount } = hostsOf(context, sitemapUrls, expectedHostname);
    const foreign = [...others].filter(
      ([hostname]) => !acceptableHostnames.has(hostname) && !context.isInternalHost?.(hostname)
    );
    const invalidCount = foreign.reduce((sum, [, { count }]) => sum + count, 0);

    const plainHttp = plainHttpOf(sitemapUrls, baseUrl);
    const twin = twinHostOf(sitemapUrls, baseUrl);
    const twinRedirects = twin.count > 0 && (await leadToOwnHost(context, twin.first, baseUrl));
    const twinHost = twinRedirects ? getHostname(twin.first[0]) : null;
    const twinText = twinHost && `the sitemap lists ${counted(twin.count, 'address', 'addresses')} on ${twinHost}, which redirects to ${expectedHostname}`;
    const httpText = `the sitemap lists ${counted(plainHttp.count, 'http:// address', 'http:// addresses')}; the site is served on https`;
    const formText = [twinText, plainHttp.count > 0 && httpText].filter(Boolean).join('; ');
    const formAdvice = `List the ${twinHost ? `${baseUrl}/` : 'https://'} address of each page in the sitemap`;

    const details = {
      sitemapUrl: fetchedSitemapUrl,
      isSitemapIndex: isIndex,
      totalUrls: sitemapUrls.length,
      expectedHostnames: Array.from(acceptableHostnames),
      invalidCount,
      ...(besideCount > 0 && { ownSitemapHostCount: besideCount }),
      invalidDomainUrls: foreign
        .flatMap(([hostname, { first }]) => first.map(({ url, at }) => ({ url, hostname, at })))
        .sort((a, b) => a.at - b.at)
        .slice(0, MAX_LISTED)
        .map(({ url, hostname }) => ({ url, hostname })),
      ...(plainHttp.count > 0 && { httpCount: plainHttp.count, httpUrls: plainHttp.first }),
      ...(twin.count > 0 && { otherHostFormCount: twin.count, otherHostFormRedirects: twinRedirects, otherHostFormUrls: twin.first }),
    };

    if (invalidCount === 0 && formText) {
      return warn('crawl-sitemap-domain', `T${formText.slice(1)}`, {
        ...details,
        impact: 'Search engines are asked to index addresses that are not the ones the site serves its pages under',
        recommendation: `${formAdvice}.`,
      });
    }

    if (invalidCount === 0) {
      return pass(
        'crawl-sitemap-domain',
        besideCount > 0
          ? `All ${sitemapUrls.length} sitemap URLs belong to the expected domain, ${besideCount} of them to that of the sitemap or language set they are listed in`
          : `All ${sitemapUrls.length} sitemap URLs belong to the expected domain`,
        details
      );
    }

    // A development server's sitemap that names one host throughout names the
    // live one; two hosts, or some of its own, are a mix the live site has too
    const named = new Set(foreign.map(([hostname]) => hostname.replace(/^www\./, '')));
    if (invalidCount === sitemapUrls.length && named.size === 1) {
      const local = notToldFromLoopback('crawl-sitemap-domain', context, `the sitemap's own host, ${foreign[0][0]}, cannot be held against it`);
      if (local) return { ...local, details: { ...details, ...local.details } };
    }

    const glued = foreign.filter(([hostname]) => lacksSlash(hostname, expectedHostname)).reduce((sum, [, { count }]) => sum + count, 0);
    if (glued === invalidCount) {
      const share = (invalidCount / sitemapUrls.length) * 100;
      return (share > 10 ? fail : warn)(
        'crawl-sitemap-domain',
        `${counted(glued, 'sitemap URL lacks', 'sitemap URLs lack')} the slash after the domain, so ${glued === 1 ? 'it names' : 'they name'} a host that does not exist${formText ? `; ${formText}` : ''}`,
        { ...details, missingSlashCount: glued, recommendation: `Write the slash between ${expectedHostname} and the path${formText ? `. ${formAdvice}` : ''}` }
      );
    }

    const alsoForm = formText ? `; ${formText}` : '';
    // Calculate severity based on percentage
    const invalidPercent = (invalidCount / sitemapUrls.length) * 100;

    if (invalidPercent > 10) {
      return fail(
        'crawl-sitemap-domain',
        `${invalidCount} of ${sitemapUrls.length} sitemap URLs (${invalidPercent.toFixed(1)}%) have incorrect domain${alsoForm}`,
        {
          ...details,
          impact: 'Search engines will ignore URLs that do not match the sitemap domain',
          recommendation: `Remove cross-domain URLs from the sitemap or fix incorrect domain formatting${formText ? `. ${formAdvice}` : ''}`,
        }
      );
    }

    return warn(
      'crawl-sitemap-domain',
      `${counted(invalidCount, 'sitemap URL has a', 'sitemap URLs have a')} different domain than expected${alsoForm}`,
      {
        ...details,
        recommendation: `Review and remove cross-domain URLs from the sitemap${formText ? `. ${formAdvice}` : ''}`,
      }
    );
  },
});
