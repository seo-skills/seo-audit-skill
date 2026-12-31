import type { AuditContext, DiscoverySource, RuleResult, SiteContext } from '../../types.js';
import { canonicalElsewhere, noPageHere, oncePerCrawl } from '../../site/groups.js';
import { addressesOf, linkingPageCount, linksInFrom } from '../../site/redirect-aliases.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { linkingPages, linksToForms } from '../links/inbound.js';
import { asFarAsRead, folderAdvice } from '../links/partial-crawl.js';
import { getOwnPageInfo } from './site-page-utils.js';

const SOURCE_LABELS: Record<DiscoverySource, string> = {
  link: 'an internal link',
  canonical: 'a canonical tag',
  redirect: 'a redirect',
  sitemap: 'the XML sitemap',
  entry: 'the crawl entry point',
  hreflang: 'an hreflang annotation',
  pagination: 'a rel=next/prev link',
};

const REPORTABLE_SOURCES: DiscoverySource[] = ['canonical', 'redirect', 'sitemap', 'hreflang', 'pagination'];

/** URLs no link leads to, and those only such URLs link to */
const isolatedUrls = oncePerCrawl((site): ReadonlySet<string> => {
  const discovery = site.discoverySourceByUrl ?? new Map<string, Set<DiscoverySource>>();
  const isolatedBase = new Set<string>();
  for (const [u, s] of discovery) {
    if (!s.has('link') && !s.has('entry')) {
      isolatedBase.add(u);
    }
  }

  const isolatedPropagated = new Set<string>(isolatedBase);
  for (const [u, s] of discovery) {
    if (isolatedBase.has(u) || !s.has('link') || s.has('entry')) continue;
    const linkers = site.inboundLinksByUrl.get(u);
    if (!linkers || linkers.size === 0) continue;
    let allIsolated = true;
    for (const from of linkers) {
      if (!isolatedBase.has(from)) {
        allIsolated = false;
        break;
      }
    }
    if (allIsolated) {
      isolatedPropagated.add(u);
    }
  }
  // However long the chain from a sitemap page nothing links to
  for (const u of site.unreached ?? []) isolatedPropagated.add(u);
  return isolatedPropagated;
});

/** A page to which too few links lead, unless it does not ask to be found, or the crawl did not read enough to know */
function isolated(context: AuditContext, message: string, details: Record<string, unknown>): RuleResult {
  const { url, site } = context;
  // Links help a page to be found in search, which this one asks not to be
  if (getOwnPageInfo(context)?.noindex) {
    return notMeasured('crawl-isolated-url', 'Not judged: the page is noindex, so links to it have nothing to lift in search', undefined, 'not-applicable');
  }
  const canonical = site && canonicalElsewhere(site, url);
  if (canonical !== undefined) {
    return notMeasured('crawl-isolated-url', `Not judged: the page names ${canonical} as its canonical, so that is the page to link to`, undefined, 'not-applicable');
  }
  return asFarAsRead(context, fail('crawl-isolated-url', message, details));
}

/** A page that only isolated pages link to */
function isolatedLinkersOnly(context: AuditContext, linkers: string[], sources: ReadonlySet<DiscoverySource>): RuleResult {
  return isolated(
    context,
    `URL is only linked from other isolated URLs: ${linkers.slice(0, 3).join(', ')}`,
    {
      isolationKind: 'isolated-linkers-only',
      discoverySources: [...sources],
      inboundLinkers: linkers,
      impact:
        'The only links to this page come from pages that are themselves unreachable by links, so the whole chain is invisible to link-based discovery.',
      recommendation:
        'Link to this page - or to the pages linking to it - from ordinarily linked, indexable content.',
    }
  );
}

/**
 * Whether links lead from the start page to a page, through addresses that
 * redirect and forms that name it as canonical too. A page linked by such an
 * address alone is in `isolatedUrls`, which reads direct links.
 */
function isReached(site: SiteContext, url: string): boolean {
  const isolatedPropagated = isolatedUrls(site);
  // Grows while it is read; pages that only link to one another are each met once
  const chain = new Set([url]);
  for (const page of chain) {
    if (!isolatedPropagated.has(page) || addressesOf(site, page).some((address) => site.depthByUrl.has(address))) return true;
    for (const from of [...linkingPages(site, page).keys(), ...linksToForms(site, page).from]) chain.add(from);
  }
  return false;
}

/** The result of a page linked only by another address of it, one that redirects here or whose canonical names it; undefined without such a link */
function throughOtherAddress(context: AuditContext, site: SiteContext, url: string, sources: ReadonlySet<DiscoverySource>): RuleResult | undefined {
  const redirected = [...linkingPages(site, url).keys()];
  const forms = [...linksToForms(site, url).from];
  // A page with a depth is a click path from the start page away, even where each step of the path redirects
  const reached = site.depthByUrl.has(url) ? redirected : redirected.filter((from) => isReached(site, from));
  if (reached.length > 0) {
    return pass('crawl-isolated-url', 'URL is reachable through internal links to an address that redirects to it', {
      discoverySources: [...sources],
      inboundLinkerCount: reached.length,
      throughRedirects: true,
    });
  }
  const reachedForms = forms.filter((from) => isReached(site, from));
  if (reachedForms.length > 0) {
    return pass('crawl-isolated-url', 'URL is reachable through internal links to an address whose canonical names it', {
      discoverySources: [...sources],
      inboundLinkerCount: reachedForms.length,
      throughCanonicals: true,
    });
  }
  const linkers = [...new Set([...redirected, ...forms])];
  return linkers.length > 0 ? isolatedLinkersOnly(context, linkers, sources) : undefined;
}

export const crawlIsolatedUrlRule = defineRule({
  id: 'crawl-isolated-url',
  name: 'Isolated URL',
  description: 'Checks that the page is reachable through ordinary internal links, not only canonicals, redirects or the sitemap',
  category: 'crawl',
  weight: 8,
  run: (context: AuditContext) => {
    const site = context.site;
    const discovery = site?.discoverySourceByUrl;
    if (!site || !discovery) {
      return notMeasured(
        'crawl-isolated-url',
        'Checking how the URL was discovered needs the crawl\'s per-URL discovery records - run with --crawl to build them', undefined, 'needs-crawl'
      );
    }

    const missing = noPageHere(site, context.url);
    if (missing !== undefined) return notMeasured('crawl-isolated-url', `Not judged: ${missing}`, undefined, 'not-compared');

    const url = site.normalize(context.url);
    const sources = discovery.get(url);
    if (!sources) {
      return notMeasured(
        'crawl-isolated-url',
        'No discovery record for this URL - its reachability cannot be judged',
        { url: context.url }
      );
    }

    const isolatedPropagated = isolatedUrls(site);

    if (sources.has('entry') || url === site.entryUrl) {
      return pass('crawl-isolated-url', 'Crawl entry point', {
        discoverySources: [...sources],
      });
    }

    if (!sources.has('link')) {
      const through = throughOtherAddress(context, site, url, sources);
      if (through) return through;
      const foundVia = REPORTABLE_SOURCES.filter((s) => sources.has(s)).map(
        (s) => SOURCE_LABELS[s]
      );
      return isolated(
        context,
        `URL is isolated: no internal link leads to it; the crawl found it via ${foundVia.join(' and ') || 'non-link sources'}`,
        {
          isolationKind: 'no-inbound-links',
          discoverySources: [...sources],
          foundVia,
          impact:
            'Without internal anchor links, search engines may never discover this page, and it receives no internal link equity.',
          recommendation: `Link to this page from ordinary anchors on relevant, indexable pages; do not rely on canonicals, redirects or the sitemap for discovery.${folderAdvice(context)}`,
        }
      );
    }

    const linkers = site.inboundLinksByUrl.get(url);
    if (!linkers || linkers.size === 0) {
      // The link graph leaves out a page's links to itself; how the crawl found the URL counts them
      if (context.links.some((link) => link.isInternal && site.normalize(link.href) === url)) {
        const through = throughOtherAddress(context, site, url, sources);
        if (through) return through;
        const foundVia = REPORTABLE_SOURCES.filter((s) => sources.has(s)).map((s) => SOURCE_LABELS[s]);
        return isolated(context, 'URL is isolated: no other page of the crawl links to it', {
          isolationKind: 'no-inbound-links',
          selfLinkOnly: true,
          discoverySources: [...sources],
          foundVia,
          impact: 'Without internal anchor links from other pages, search engines may never discover this page, and it receives no internal link equity.',
          recommendation: `Link to this page from ordinary anchors on other relevant, indexable pages.${folderAdvice(context)}`,
        });
      }
      return notMeasured(
        'crawl-isolated-url',
        'Discovery records show an inbound link but the link graph has none - the records disagree',
        { discoverySources: [...sources] }
      );
    }

    // Named without the URLs that repeat a page's links, unless there is nothing else
    const counted = [...linkers].filter(linksInFrom(site, url));
    const named = counted.length > 0 ? counted : [...linkers];

    if (site.pages) {
      const linkerInfos = [...linkers].map((from) => site.pages!.get(from));
      if (
        linkerInfos.length > 0 &&
        linkerInfos.every((info) => info && info.noindex && !info.nofollow)
      ) {
        return isolated(
          context,
          `The only links to this URL come from ${named.length === 1 ? 'a noindex,follow page' : 'noindex,follow pages'}: ${named.slice(0, 3).join(', ')}`,
          {
            isolationKind: 'noindex-follow-only',
            discoverySources: [...sources],
            inboundLinkers: named,
            impact:
              'Once the noindex linking pages drop out of the index, search engines lose the only links to this URL.',
            recommendation:
              'Link to this page from at least one indexable page so the discovery path survives.',
          }
        );
      }
    }

    let allLinkersIsolated = true;
    for (const from of linkers) {
      if (!isolatedPropagated.has(from)) {
        allLinkersIsolated = false;
        break;
      }
    }
    if (allLinkersIsolated) {
      return isolatedLinkersOnly(context, named, sources);
    }

    return pass('crawl-isolated-url', 'URL is reachable through internal links', {
      discoverySources: [...sources],
      inboundLinkerCount: linkingPageCount(site, url),
    });
  },
});
