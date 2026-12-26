import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { noPageHere } from '../../site/groups.js';
import { addressesOf, landingKey, linkingPageCount, redirectsTo } from '../../site/redirect-aliases.js';

/**
 * Rule: Inbound Internal Links
 *
 * Measures how many pages link to this one. Inbound internal links carry
 * ranking signal and are how crawlers reach a page. A page with none fails
 * here; a page hanging off a single followed link is `links-weak-inbound`'s
 * warning, so it is not counted twice.
 *
 * A page followed from a link always has one inbound link, so the pages with
 * none are those a crawl read from the sitemap (`crawler.crawl_sitemap_urls`,
 * on by default). `crawl-sitemap-orphan-urls` names every unlinked sitemap URL
 * once for the site, whether the crawl read it or not.
 *
 * A link to a URL that redirects here counts, and a URL that redirects is not
 * judged: it is an address of the page it leads to, not a page.
 *
 * Requires the site-wide link graph, so it runs in crawl mode only.
 */
export const orphanPagesRule = defineRule({
  id: 'links-orphan-pages',
  name: 'Inbound Internal Links',
  description:
    'Measures how many internal pages link to this one; crawl-sitemap-orphan-urls lists the sitemap URLs no page links to',
  category: 'links',
  weight: 6,
  run: (context: AuditContext) => {
    const site = context.site;

    if (!site) {
      return notMeasured(
        'links-orphan-pages',
        'Inbound link counting needs the site-wide link graph - run with --crawl to build it', undefined, 'needs-crawl'
      );
    }

    const missing = noPageHere(site, context.url);
    if (missing !== undefined) return notMeasured('links-orphan-pages', `Not judged: ${missing}`, undefined, 'not-compared');

    const url = site.normalize(context.url);
    const own = landingKey(site, url);
    const inbound = new Set(
      addressesOf(site, url).flatMap((address) => [...(site.inboundLinksByUrl.get(address) ?? [])].map((from) => landingKey(site, from)))
    );
    inbound.delete(own);
    const inboundCount = inbound.size;
    const outboundCount = site.outboundLinksByUrl.get(url)?.size ?? 0;

    // The rest are the page's `inlinks`: pages that name this address itself
    const throughRedirects = inboundCount - linkingPageCount(site, url);

    const details = {
      inboundLinkCount: inboundCount,
      ...(throughRedirects > 0 && { throughRedirects }),
      outboundInternalLinkCount: outboundCount,
      pagesCrawled: site.pageCount,
      linkedFrom: Array.from(inbound).slice(0, 5),
    };

    // The entry URL is where the crawl began; nothing inside the crawl is
    // expected to link "down" to it, so its inbound count says nothing.
    if (url === site.entryUrl) {
      return pass(
        'links-orphan-pages',
        'Crawl entry point - pages inside the crawl are not expected to link back to where it started',
        details
      );
    }

    // A crawl of one page has no graph to speak of.
    if (site.pageCount < 2) {
      return notMeasured(
        'links-orphan-pages',
        'Only one page was crawled, which is too few to measure inbound linking',
        details
      );
    }

    const page = redirectsTo(site, url);
    if (page !== undefined) {
      return notMeasured('links-orphan-pages', `Not judged: redirects to ${page}, where links to this URL count`, details, 'not-compared');
    }

    if (inboundCount === 0) {
      return fail(
        'links-orphan-pages',
        `No internal links point to this page across ${site.pageCount} crawled pages`,
        {
          ...details,
          impact:
            'Crawlers find pages by following links. An orphan is discoverable only via the sitemap or an external link, receives no internal link equity, and is easily missed during site changes.',
        }
      );
    }

    if (inboundCount === 1) {
      return pass(
        'links-orphan-pages',
        'One internal page links here; a single followed link is judged by links-weak-inbound',
        details
      );
    }

    return pass(
      'links-orphan-pages',
      `${inboundCount} internal pages link here${throughRedirects > 0 ? `, ${throughRedirects} of them only through a URL that redirects here` : ''}`,
      details
    );
  },
});
