import type { AuditContext, SiteContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { formsNaming } from '../../site/canonical-forms.js';
import { canonicalElsewhere, noPageHere, oncePerCrawl, pageOutcome } from '../../site/groups.js';
import { addressesOf, landingKey, linkingPageCount, redirectsTo } from '../../site/redirect-aliases.js';
import { asFarAsRead, folderAdvice } from './partial-crawl.js';
import { counted } from '../count.js';

/** The crawled pages by their main content, where they have any */
const byContent = oncePerCrawl((site) => {
  const pages = new Map<string, string[]>();
  for (const [url, info] of site.pages ?? []) {
    const hash = info.mainHash ?? info.contentHash;
    if (hash === undefined || pageOutcome(info) !== 'ok' || redirectsTo(site, url) !== undefined) continue;
    const same = pages.get(hash);
    if (same) same.push(url);
    else pages.set(hash, [url]);
  }
  return pages;
});

/** Another address with the same main content that pages do link to: `/guide` for `/guide.html` */
function linkedTwin(site: SiteContext, url: string): string | undefined {
  const info = site.pages?.get(url);
  const hash = info?.mainHash ?? info?.contentHash;
  const same = hash === undefined ? [] : (byContent(site).get(hash) ?? []);
  return same.find((other) => other !== url && linkingPageCount(site, other) > 0);
}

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
 * So does a link to another form of the page (`/form?ref=menu`) whose canonical
 * names it: a search engine takes such a link for one to this page. A
 * different page that names this one as canonical, as when a template puts the
 * home page there on every page, does not count: its links lead to that page.
 *
 * A page whose content also stands at an address that pages do link to is that
 * page's old or second address: the finding names the other one. Where the crawl
 * left many linked pages unread, a link may be on one of them (`asFarAsRead`).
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
    // The rest are the page's `inlinks`: pages that name this address itself
    const throughRedirects = inbound.size - linkingPageCount(site, url);

    const { forms, others } = formsNaming(site, own);
    const same = new Set([own, ...forms.map((form) => landingKey(site, form))]);
    const linkedFormFrom = new Set<string>();
    for (const form of forms) {
      for (const address of addressesOf(site, form)) {
        for (const linker of site.inboundLinksByUrl.get(address) ?? []) {
          const from = landingKey(site, linker);
          // One form of the page linking to another is the page linking to itself
          if (!same.has(from) && !inbound.has(from)) linkedFormFrom.add(from);
        }
      }
    }
    const throughCanonicals = linkedFormFrom.size;
    for (const from of linkedFormFrom) inbound.add(from);
    const inboundCount = inbound.size;
    const outboundCount = site.outboundLinksByUrl.get(url)?.size ?? 0;

    const details = {
      inboundLinkCount: inboundCount,
      ...(throughRedirects > 0 && { throughRedirects }),
      ...(throughCanonicals > 0 && { throughCanonicals }),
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
      const canonical = canonicalElsewhere(site, url);
      if (canonical !== undefined) {
        return notMeasured('links-orphan-pages', `Not judged: the page names ${canonical} as its canonical, so that is the page to link to`, details, 'not-applicable');
      }
      const twin = linkedTwin(site, url);
      if (twin !== undefined) {
        return asFarAsRead(context, fail('links-orphan-pages', `No internal links point to this page across ${site.pageCount} crawled pages; the same content is linked at ${twin}`, {
          ...details,
          linkedTwin: twin,
          recommendation: 'Do not add links to this address: redirect it (301) to the linked one, or name that one in its canonical, and list only that one in the sitemap.',
        }));
      }
      return asFarAsRead(context, fail(
        'links-orphan-pages',
        `No internal links point to this page across ${site.pageCount} crawled pages${
          others.length > 0 ? `; ${counted(others.length, 'different page names', 'different pages name')} it as canonical, and links to those do not count` : ''
        }`,
        {
          ...details,
          ...(others.length > 0 && { otherPagesNamingThisCanonical: others.length, examplePagesNamingThisCanonical: others.slice(0, 5) }),
          impact:
            'Crawlers find pages by following links. An orphan is discoverable only via the sitemap or an external link, receives no internal link equity, and is easily missed during site changes.',
          recommendation: `Link to this page from a relevant page.${folderAdvice(context)}`,
        }
      ));
    }

    if (inboundCount === 1) {
      return pass(
        'links-orphan-pages',
        throughCanonicals === 1
          ? 'One internal page links here, through an address whose canonical names this page'
          : 'One internal page links here; a single followed link is judged by links-weak-inbound',
        details
      );
    }

    return pass(
      'links-orphan-pages',
      `${inboundCount} internal pages link here${throughRedirects > 0 ? `, ${throughRedirects} of them only through a URL that redirects here` : ''}${
        throughCanonicals > 0 ? `, ${throughCanonicals === inboundCount ? 'all' : throughCanonicals} of them only through an address whose canonical names this page` : ''
      }`,
      details
    );
  },
});
