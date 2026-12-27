import type { AuditContext, SiteContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { noPageHere } from '../../site/groups.js';
import { landingKey } from '../../site/redirect-aliases.js';
import { getInboundEdges, NEEDS_SITE_GRAPH_MESSAGE } from './inbound.js';
import { counted } from '../count.js';

/** Named under a URL that redirects to it, a page still names itself */
function isCanonicalizedAway(site: SiteContext, from: string): boolean {
  const canonical = site.pages?.get(from)?.canonical;
  return typeof canonical === 'string' && canonical.length > 0 && landingKey(site, canonical) !== landingKey(site, from);
}

export const inboundLowQualityRule = defineRule({
  id: 'links-inbound-low-quality',
  name: 'Inbound Links Passing No Link Equity',
  description:
    'Warns when every inbound internal link is nofollow or comes from a canonicalized page, so none pass link equity',
  category: 'links',
  weight: 3,
  run: (context: AuditContext) => {
    const edges = getInboundEdges(context);

    if (edges === null) {
      return notMeasured('links-inbound-low-quality', NEEDS_SITE_GRAPH_MESSAGE, undefined, 'needs-crawl');
    }

    const missing = noPageHere(context.site!, context.url);
    if (missing !== undefined) return notMeasured('links-inbound-low-quality', `Not judged: ${missing}`, undefined, 'not-compared');

    if (edges.length === 0) {
      return pass(
        'links-inbound-low-quality',
        'No inbound internal links - inbound link counting is covered by links-orphan-pages'
      );
    }

    const site = context.site!;
    const nofollowCount = edges.filter((edge) => edge.nofollow).length;
    const canonicalizedSourceCount = edges.filter((edge) => isCanonicalizedAway(site, edge.from)).length;
    const equityPassing = edges.filter(
      (edge) => !edge.nofollow && !isCanonicalizedAway(site, edge.from)
    );

    const details = {
      inboundEdgeCount: edges.length,
      nofollowCount,
      canonicalizedSourceCount,
      equityPassingCount: equityPassing.length,
    };

    if (equityPassing.length === 0) {
      return warn(
        'links-inbound-low-quality',
        `No inbound internal link passes link equity - every link is nofollow or from a page canonicalized elsewhere`,
        {
          ...details,
          suggestion:
            'Earn followed links from indexable, self-canonical pages so this URL receives internal link equity',
        }
      );
    }

    return pass(
      'links-inbound-low-quality',
      `${equityPassing.length} of ${counted(edges.length, 'inbound internal link')} ${equityPassing.length === 1 ? 'passes' : 'pass'} link equity`,
      details
    );
  },
});
