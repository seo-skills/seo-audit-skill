import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { noPageHere } from '../../site/groups.js';
import { asFarAsRead } from './partial-crawl.js';
import { getInboundEdges, NEEDS_SITE_GRAPH_MESSAGE } from './inbound.js';
import { agree, counted, every } from '../count.js';

export const inboundAllNofollowRule = defineRule({
  id: 'links-inbound-all-nofollow',
  name: 'Inbound Links All Nofollow',
  description:
    'Warns when every internal link pointing to this page is nofollow, so no link equity reaches it',
  category: 'links',
  weight: 2,
  run: (context: AuditContext) => {
    const edges = getInboundEdges(context);

    if (edges === null) {
      return notMeasured('links-inbound-all-nofollow', NEEDS_SITE_GRAPH_MESSAGE, undefined, 'needs-crawl');
    }

    const missing = noPageHere(context.site!, context.url);
    if (missing !== undefined) return notMeasured('links-inbound-all-nofollow', `Not judged: ${missing}`, undefined, 'not-compared');

    if (edges.length === 0) {
      return pass(
        'links-inbound-all-nofollow',
        'No inbound internal links - inbound link counting is covered by links-orphan-pages'
      );
    }

    const nofollowCount = edges.filter((edge) => edge.nofollow).length;
    const details = {
      inboundEdgeCount: edges.length,
      nofollowCount,
      followedCount: edges.length - nofollowCount,
    };

    if (nofollowCount === edges.length) {
      return asFarAsRead(context, warn(
        'links-inbound-all-nofollow',
        `${every(edges.length, 'inbound internal link')} ${agree(edges.length, 'is', 'are')} nofollow, so no link equity reaches this page`,
        {
          ...details,
          suggestion:
            'If these pages should pass ranking signal, remove nofollow from the internal links pointing here',
        }
      ));
    }

    return pass(
      'links-inbound-all-nofollow',
      `${edges.length - nofollowCount} of ${counted(edges.length, 'inbound internal link')} ${edges.length - nofollowCount === 1 ? 'is' : 'are'} followed`,
      details
    );
  },
});
