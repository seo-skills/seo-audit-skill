import { crawlOf, noPageHere } from '../../site/groups.js';
import type { AuditContext, SiteContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { asFarAsRead } from './partial-crawl.js';
import { linkedByDesign } from './linked-by-design.js';
import { getInboundEdges, NEEDS_SITE_GRAPH_MESSAGE } from './inbound.js';
import { isGenericAnchorText } from '../generic-link-text.js';
import { GENERIC_ALT_PATTERNS } from '../images/alt-quality.js';
import { agree, counted, every } from '../count.js';

/** One page giving this many addresses the same anchor tells none of them apart */
const MIN_SHARED = 3;

/** Per crawl: `page + anchor` → how many addresses that page links with it */
const targetsCache = new WeakMap<object, Map<string, number>>();

const anchorKey = (from: string, anchor: string): string => `${from}\n${anchor.trim().toLowerCase()}`;

function targetsByAnchor(site: SiteContext): Map<string, number> {
  const cached = targetsCache.get(crawlOf(site));
  if (cached) return cached;
  const counts = new Map<string, number>();
  for (const edges of site.inboundEdgesByUrl?.values() ?? []) {
    for (const key of new Set(edges.map((edge) => anchorKey(edge.from, edge.anchor)))) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  targetsCache.set(crawlOf(site), counts);
  return counts;
}

function isGenericAnchor(anchor: string): boolean {
  const text = anchor.trim().toLowerCase();

  if (!text || text.length < 2) return true;

  // An image link's anchor is its alt, where "arrow" and "logo" say as little
  return GENERIC_ALT_PATTERNS.includes(text) || isGenericAnchorText(text);
}

export const inboundAnchorTextRule = defineRule({
  id: 'links-inbound-anchor-text',
  name: 'Descriptive Inbound Anchor Text',
  description:
    'Warns when every followed internal link pointing to this page uses generic anchor text like "click here"',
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

    const generic = followed.filter(
      (edge) =>
        isGenericAnchor(edge.anchor) ||
        (targetsByAnchor(context.site!).get(anchorKey(edge.from, edge.anchor)) ?? 0) >= MIN_SHARED
    );
    const details = {
      followedInboundCount: followed.length,
      genericAnchorCount: generic.length,
      genericAnchors: generic
        .map((edge) => ({ from: edge.from, anchor: edge.anchor }))
        .slice(0, 5),
    };

    if (generic.length === followed.length) {
      const byDesign = linkedByDesign(context);
      if (byDesign) return pass('links-inbound-anchor-text', byDesign, details);
      return asFarAsRead(context, warn(
        'links-inbound-anchor-text',
        `${every(followed.length, 'followed inbound internal link')} ${agree(followed.length, 'uses', 'use')} generic anchor text`,
        {
          ...details,
          suggestion:
            'Ask for descriptive anchor text on internal links pointing here - it tells search engines what this page is about',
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
