import type { AuditContext, SiteContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { addressOf, noPageHere, oncePerCrawl } from '../../site/groups.js';
import { isHomepageUrl } from '../content/page-kind.js';
import { counted } from '../count.js';

/**
 * Maximum recommended click depth from the entry point.
 *
 * Three clicks is the common guideline: beyond it, pages get crawled less
 * often and receive noticeably less internal link equity.
 */
const MAX_RECOMMENDED_DEPTH = 3;

/** Beyond this, a page is effectively buried. */
const SEVERE_DEPTH = 5;

function bareHost(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * Clicks from the home page of a page's own host, for the hosts a crawl
 * covers besides its start page's: a visitor of a help centre enters at its
 * home page, not at the shop's. Only links between pages of that host count.
 */
const depthOnOwnHost = oncePerCrawl((site) => depthsFrom(site, isHomepageUrl));

/** The same from one home page per host: `/`, or its language home pages when the crawl has no `/` there */
export const depthFromHostRoot = oncePerCrawl((site) => {
  const isRoot = (url: string) => URL.canParse(url) && new URL(url).pathname === '/';
  const rooted = new Set([...(site.pages?.keys() ?? [])].filter((url) => isRoot(url) && noPageHere(site, url) === undefined).map(bareHost));
  return depthsFrom(site, (url) => (rooted.has(bareHost(url)) ? isRoot(url) : isHomepageUrl(url)));
});

function depthsFrom(site: SiteContext, isEntry: (url: string) => boolean): Map<string, number> {
  const start = bareHost(site.entryUrl);
  const depths = new Map<string, number>();
  const outbound = new Map<string, string[]>();
  const add = (from: string, to: string) => {
    const targets = outbound.get(from);
    if (targets) targets.push(to);
    else outbound.set(from, [to]);
  };
  if (site.inboundEdgesByUrl) {
    for (const [to, edges] of site.inboundEdgesByUrl) for (const { from, nofollow } of edges) if (!nofollow) add(from, to);
  } else {
    for (const [from, targets] of site.outboundLinksByUrl ?? []) for (const to of targets) add(from, to);
  }

  const reached: string[] = [];
  const reach = (url: string, depth: number) => {
    if (depths.has(url)) return;
    depths.set(url, depth);
    reached.push(url);
    const landing = site.redirectTargetByUrl?.get(url);
    if (landing !== undefined && bareHost(landing) === bareHost(url)) reach(landing, depth);
  };
  // A home page no link leads to from the start page is still where its host is entered
  for (const url of site.pages?.keys() ?? site.depthByUrl.keys()) {
    if (bareHost(url) !== start && isEntry(url) && noPageHere(site, url) === undefined) reach(url, 0);
  }
  // The list grows while it is read: pages come in order of their distance
  for (const from of reached) {
    for (const to of outbound.get(from) ?? []) if (bareHost(to) === bareHost(from)) reach(to, depths.get(from)! + 1);
  }
  return depths;
}

/**
 * Rule: Page Depth
 *
 * Measures click distance from the crawl entry point — how many links a user
 * or crawler must follow to reach this page.
 *
 * This is deliberately not inferred from the URL path. A page at
 * `/a/b/c/d/` may be linked directly from the homepage (depth 1), and a page
 * at `/promo` may be reachable only through four other pages. Only the crawl
 * graph knows which, so this runs in crawl mode.
 *
 * In a crawl of several hosts, a page on another host than the start page's is
 * judged from its own host's home page when that is nearer, or when no link
 * leads to it from the start page.
 */
export const depthRule = defineRule({
  id: 'links-depth',
  name: 'Page Depth',
  description:
    'Checks click distance from the crawl entry point (more than 3 clicks is hard to reach)',
  category: 'links',
  weight: 4,
  run: (context: AuditContext) => {
    const site = context.site;

    if (!site) {
      return notMeasured(
        'links-depth',
        'Click depth needs the site-wide link graph - run with --crawl to measure it', undefined, 'needs-crawl'
      );
    }

    const missing = noPageHere(site, context.url);
    if (missing !== undefined) return notMeasured('links-depth', `Not judged: ${missing}`, undefined, 'not-compared');

    const url = site.normalize(context.url);
    const depth = site.depthByUrl.get(url);

    const onHost = depthOnOwnHost(site).get(url);
    const clicks = Math.min(depth ?? Infinity, onHost ?? Infinity);

    if (clicks === Infinity) {
      return notMeasured('links-depth', 'Page was not reached by following links from the entry point', {
        url: addressOf(site, url),
      });
    }

    const nearer = depth === undefined || clicks < depth;
    const from = nearer ? `the home page of ${new URL(url).hostname}` : 'the entry point';

    const details = {
      ...(depth !== undefined && { depth }),
      ...(nearer && { depthOnHost: clicks }),
      entryUrl: site.entryUrl,
      maxRecommended: MAX_RECOMMENDED_DEPTH,
      pagesCrawled: site.pageCount,
    };

    if (depth === 0) {
      return pass('links-depth', 'Crawl entry point (depth 0)', details);
    }

    if (clicks === 0) {
      const fromEntry = depth === undefined ? 'which no followed link leads to from the entry point' : `${counted(depth, 'click')} from the entry point`;
      return pass('links-depth', `Home page of its own host, ${fromEntry}`, details);
    }

    if (clicks > SEVERE_DEPTH) {
      return fail(
        'links-depth',
        `Page is ${clicks} clicks from ${from}, well beyond the ${MAX_RECOMMENDED_DEPTH}-click guideline`,
        {
          ...details,
          impact:
            'Deeply buried pages are crawled less often and inherit little internal link equity. Link to them from a hub or category page closer to the entry point.',
        }
      );
    }

    if (clicks > MAX_RECOMMENDED_DEPTH) {
      return warn(
        'links-depth',
        `Page is ${clicks} clicks from ${from} (more than the recommended ${MAX_RECOMMENDED_DEPTH})`,
        details
      );
    }

    return pass(
      'links-depth',
      `Page is ${counted(clicks, 'click')} from ${from}`,
      details
    );
  },
});
