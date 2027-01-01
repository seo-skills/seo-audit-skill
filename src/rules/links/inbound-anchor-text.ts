import { landingKey } from '../../site/redirect-aliases.js';
import { addressOf, canonicalElsewhere, crawlOf, noPageHere } from '../../site/groups.js';
import type { AuditContext, SiteContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { asFarAsRead } from './partial-crawl.js';
import { linkedByDesign } from './linked-by-design.js';
import { getInboundEdges, NEEDS_SITE_GRAPH_MESSAGE } from './inbound.js';
import { getOwnPageInfo } from '../crawl/site-page-utils.js';
import { isGenericAnchorText } from '../generic-link-text.js';
import { GENERIC_ALT_PATTERNS } from '../images/alt-quality.js';
import { agree, counted, every } from '../count.js';

/** One page giving this many pages the same anchor tells none of them apart */
const MIN_SHARED = 3;

/** Per crawl: `page + anchor` → how many pages that page links with it */
const targetsCache = new WeakMap<object, Map<string, number>>();

const anchorKey = (from: string, anchor: string): string => `${from}\n${anchor.trim().toLowerCase()}`;

/** The page an address stands for: `/europe/home` and `/europe/home?v=welcome` with one canonical are one page, as is a URL that redirects */
function pageAt(site: SiteContext, url: string): string {
  const page = landingKey(site, url);
  const canonical = site.pages?.get(page)?.canonical;
  return canonical ? landingKey(site, canonical) : page;
}

function targetsByAnchor(site: SiteContext): Map<string, number> {
  const cached = targetsCache.get(crawlOf(site));
  if (cached) return cached;
  const targets = new Map<string, Set<string>>();
  for (const [url, edges] of site.inboundEdgesByUrl ?? []) {
    const page = pageAt(site, url);
    for (const { from, anchor } of edges) {
      const key = anchorKey(from, anchor);
      const pages = targets.get(key);
      if (pages) pages.add(page);
      else targets.set(key, new Set([page]));
    }
  }
  const counts = new Map([...targets].map(([key, pages]) => [key, pages.size]));
  targetsCache.set(crawlOf(site), counts);
  return counts;
}

/** Whether a link of an A to Z index names its page: "K" to `/index/K` or `?letter=K` */
function namesLetterPage(anchor: string, url: string): boolean {
  const letter = anchor.trim().toLowerCase();
  if (!/^\p{L}$/u.test(letter) || !URL.canParse(url)) return false;
  const { pathname, searchParams } = new URL(url);
  let last = pathname.split('/').filter(Boolean).at(-1) ?? '';
  try {
    last = decodeURIComponent(last);
  } catch {
    // A stray `%`: the part as it is written
  }
  return [last, ...searchParams.values()].some((value) => value.toLowerCase() === letter);
}

function isGenericAnchor(anchor: string, url: string): boolean {
  if (namesLetterPage(anchor, url)) return false;
  const text = anchor.trim().toLowerCase();

  if (!text || text.length < 2) return true;

  // An image link's anchor is its alt, where "arrow" and "logo" say as little
  return GENERIC_ALT_PATTERNS.includes(text) || isGenericAnchorText(text);
}

/** How many of the other pages a shared text leads to are named */
const MAX_OTHERS = 3;

/** Some of the other pages that `from` links with the same text */
function othersWith(site: SiteContext, from: string, anchor: string, own: string): string[] {
  const key = anchorKey(from, anchor);
  const others = new Set<string>();
  for (const url of site.outboundLinksByUrl.get(from) ?? []) {
    const page = pageAt(site, url);
    if (page === own || others.has(page)) continue;
    if (site.inboundEdgesByUrl?.get(url)?.some((edge) => edge.from === from && anchorKey(from, edge.anchor) === key)) others.add(page);
    if (others.size === MAX_OTHERS) break;
  }
  return [...others].map((other) => addressOf(site, other));
}

export const inboundAnchorTextRule = defineRule({
  id: 'links-inbound-anchor-text',
  name: 'Descriptive Inbound Anchor Text',
  description:
    'Warns when every followed internal link pointing to this page uses generic anchor text like "click here", or a text the same page gives to others too',
  category: 'links',
  weight: 2,
  run: (context: AuditContext) => {
    const edges = getInboundEdges(context);

    if (edges === null) {
      return notMeasured('links-inbound-anchor-text', NEEDS_SITE_GRAPH_MESSAGE, undefined, 'needs-crawl');
    }

    const missing = noPageHere(context.site!, context.url);
    if (missing !== undefined) return notMeasured('links-inbound-anchor-text', `Not judged: ${missing}`, undefined, 'not-compared');

    if (edges.length === 0) {
      return pass(
        'links-inbound-anchor-text',
        'No inbound internal links - inbound link counting is covered by links-orphan-pages'
      );
    }

    const followed = edges.filter((edge) => !edge.nofollow);

    if (followed.length === 0) {
      return pass(
        'links-inbound-anchor-text',
        'No followed inbound internal links - covered by links-inbound-all-nofollow'
      );
    }

    /** How many pages the linking page gives this text to, this one included */
    const pagesWith = (edge: (typeof followed)[number]) => targetsByAnchor(context.site!).get(anchorKey(edge.from, edge.anchor)) ?? 0;
    const isShared = (edge: (typeof followed)[number]) => !isGenericAnchor(edge.anchor, context.url) && pagesWith(edge) >= MIN_SHARED;
    const generic = followed.filter((edge) => isGenericAnchor(edge.anchor, context.url) || isShared(edge));
    const shared = generic.filter(isShared);
    const own = pageAt(context.site!, context.url);
    const details = {
      followedInboundCount: followed.length,
      genericAnchorCount: generic.length,
      ...(shared.length > 0 && { sharedAnchorCount: shared.length }),
      genericAnchors: generic.slice(0, 5).map((edge) => ({
        from: addressOf(context.site!, edge.from),
        anchor: edge.anchor,
        ...(isShared(edge) && { alsoLeadsTo: othersWith(context.site!, edge.from, edge.anchor, own), otherPages: pagesWith(edge) - 1 }),
      })),
    };

    if (generic.length === followed.length) {
      const byDesign = linkedByDesign(context);
      if (byDesign) return pass('links-inbound-anchor-text', byDesign, details);
      // The anchor tells a search engine what a page to be found is about: not this one
      if (getOwnPageInfo(context)?.noindex) {
        return notMeasured('links-inbound-anchor-text', 'Not judged: the page is noindex, so the text of links to it tells search engines nothing', details, 'not-applicable');
      }
      const canonical = canonicalElsewhere(context.site!, context.url);
      if (canonical !== undefined) {
        return notMeasured('links-inbound-anchor-text', `Not judged: the page names ${canonical} as its canonical, so that is the page to link to`, details, 'not-applicable');
      }
      return asFarAsRead(context, warn(
        'links-inbound-anchor-text',
        `${every(followed.length, 'followed inbound internal link')} ${agree(followed.length, 'uses', 'use')} ${
          shared.length === 0
            ? 'generic anchor text'
            : `${shared.length === generic.length ? 'a text' : 'generic anchor text, or one'} that also leads to other pages: "${shared[0].anchor.trim()}" leads to ${pagesWith(shared[0]) - 1} others from ${addressOf(context.site!, shared[0].from)}`
        }`,
        {
          ...details,
          suggestion:
            shared.length === 0
              ? 'Ask for descriptive anchor text on internal links pointing here - it tells search engines what this page is about'
              : 'Give the links to this page a text of its own, one that says how it differs from the other pages linked with the same words',
        }
      ));
    }

    return pass(
      'links-inbound-anchor-text',
      `${followed.length - generic.length} of ${counted(followed.length, 'followed inbound internal link')} ${followed.length - generic.length === 1 ? 'uses' : 'use'} descriptive anchor text`,
      details
    );
  },
});
