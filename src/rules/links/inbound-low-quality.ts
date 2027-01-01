import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { addressOf, canonicalElsewhere, noPageHere } from '../../site/groups.js';
import { canonicalLanding, landingKey, redirectsTo } from '../../site/redirect-aliases.js';
import type { SiteContext } from '../../types.js';
import { asFarAsRead } from './partial-crawl.js';
import { getInboundEdges, NEEDS_SITE_GRAPH_MESSAGE } from './inbound.js';
import { counted } from '../count.js';

/** An address without its scheme and `www.`: the forms one page is served under */
const withoutForm = (url: string): string => url.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '');

/** Whether a page gives its links to another page: its canonical names one that is neither itself in another form (`www.`, http) nor the page linked */
function givesAway(site: SiteContext, from: string, linked: string): boolean {
  const canonical = canonicalElsewhere(site, from);
  if (canonical === undefined || withoutForm(site.normalize(canonical)) === withoutForm(site.normalize(from))) return false;
  return canonicalLanding(site, canonical) !== landingKey(site, linked);
}

export const inboundLowQualityRule = defineRule({
  id: 'links-inbound-low-quality',
  name: 'Inbound Links Passing No Link Equity',
  description:
    'Warns when every inbound internal link is nofollow or comes from a canonicalized page, so none pass link equity',
  category: 'links',
  weight: 3,
  run: (context: AuditContext) => {
    const all = getInboundEdges(context);

    if (all === null) {
      return notMeasured('links-inbound-low-quality', NEEDS_SITE_GRAPH_MESSAGE, undefined, 'needs-crawl');
    }

    const missing = noPageHere(context.site!, context.url);
    if (missing !== undefined) return notMeasured('links-inbound-low-quality', `Not judged: ${missing}`, undefined, 'not-compared');

    const canonical = canonicalElsewhere(context.site!, context.url);
    if (canonical !== undefined) {
      return notMeasured('links-inbound-low-quality', `Not judged: the page names ${canonical} as its canonical, so that is the page to link to`, undefined, 'not-applicable');
    }

    const page = redirectsTo(context.site!, context.url);
    if (page !== undefined) return notMeasured('links-inbound-low-quality', `Not judged: redirects to ${addressOf(context.site!, page)}, where links to this URL count`, undefined, 'not-compared');

    // An error page is no page that could pass anything on
    const edges = all.filter((edge) => noPageHere(context.site!, edge.from) === undefined);
    if (edges.length === 0 && all.length > 0) {
      return notMeasured('links-inbound-low-quality', 'Not judged: only pages that answered with an error link here', { inboundEdgeCount: all.length }, 'not-compared');
    }
    if (edges.length === 0) {
      return pass(
        'links-inbound-low-quality',
        'No inbound internal links - inbound link counting is covered by links-orphan-pages'
      );
    }

    const site = context.site!;
    const nofollowCount = edges.filter((edge) => edge.nofollow).length;
    const canonicalizedSourceCount = edges.filter((edge) => givesAway(site, edge.from, context.url)).length;
    const equityPassing = edges.filter(
      (edge) => !edge.nofollow && !givesAway(site, edge.from, context.url)
    );

    const details = {
      inboundEdgeCount: edges.length,
      nofollowCount,
      canonicalizedSourceCount,
      equityPassingCount: equityPassing.length,
    };

    if (equityPassing.length === 0) {
      return asFarAsRead(context, warn(
        'links-inbound-low-quality',
        `No inbound internal link passes link equity - every link is nofollow or from a page canonicalized elsewhere`,
        {
          ...details,
          suggestion:
            'Earn followed links from indexable, self-canonical pages so this URL receives internal link equity',
        }
      ));
    }

    return pass(
      'links-inbound-low-quality',
      `${equityPassing.length} of ${counted(edges.length, 'inbound internal link')} ${equityPassing.length === 1 ? 'passes' : 'pass'} link equity`,
      details
    );
  },
});
