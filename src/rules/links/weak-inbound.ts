import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { getInboundEdges, NEEDS_SITE_GRAPH_MESSAGE } from './inbound.js';

/**
 * Rule: Exactly one dofollow inbound link
 *
 * One followed internal link is enough to be found and not enough to look
 * important. The crawl entry URL is skipped: it is often linked only from
 * the pages it links to. Zero inbound links are left to the orphan rules.
 *
 * Linking pages are counted, not links: two links from the same page are
 * still one page vouching for this one. This rule owns the one-linking-page
 * warning; `links-orphan-pages` no longer repeats it.
 */
export const weakInboundRule = defineRule({
  id: 'links-weak-inbound',
  name: 'Single Inbound Link',
  description: 'Checks that a non-entry page has more than one dofollow inbound internal link',
  category: 'links',
  weight: 3,
  run: (context: AuditContext) => {
    const edges = getInboundEdges(context);
    if (!edges || !context.site) {
      return notMeasured('links-weak-inbound', NEEDS_SITE_GRAPH_MESSAGE, undefined, 'needs-crawl');
    }

    if (context.site.normalize(context.url) === context.site.normalize(context.site.entryUrl)) {
      return pass('links-weak-inbound', 'The crawl entry URL is not judged for a single inbound link', {
        inbound: edges.length,
      });
    }

    const followed = edges.filter((edge) => !edge.nofollow);
    const linkingPages = new Set(followed.map((edge) => context.site!.normalize(edge.from)));
    if (linkingPages.size !== 1) {
      return pass(
        'links-weak-inbound',
        linkingPages.size === 0
          ? 'No dofollow inbound links (orphan rules cover that case)'
          : `${linkingPages.size} pages link here with followed links`,
        { followed: followed.length, linkingPages: linkingPages.size }
      );
    }

    return warn('links-weak-inbound', 'Only one page links here with a followed internal link', {
      from: followed[0].from,
      anchor: followed[0].anchor,
      followed: followed.length,
      recommendation: 'Add a followed internal link from another relevant page.',
    });
  },
});
