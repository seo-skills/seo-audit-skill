import { advisedAddress } from '../../shared/advised-address.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { walkCanonical } from './site-page-utils.js';
import { pageStatus, refusedToCrawl } from '../../site/groups.js';

export const canonicalChainRule = defineRule({
  id: 'crawl-canonical-chain',
  name: 'Canonical Chain',
  description: 'Checks that the canonical target is not itself canonicalized to a different URL',
  category: 'crawl',
  weight: 6,
  run: (context: AuditContext) => {
    if (!context.site?.pages) {
      return notMeasured(
        'crawl-canonical-chain',
        'Following the canonical chain needs per-page crawl state - run with --crawl to build it', undefined, 'needs-crawl'
      );
    }

    const walk = walkCanonical(context);

    switch (walk.kind) {
      case 'none':
        return pass('crawl-canonical-chain', 'No canonical tag declared');
      case 'self':
        return pass('crawl-canonical-chain', 'Canonical is self-referencing');
      case 'ok':
        return pass('crawl-canonical-chain', 'Canonical target is a final destination', {
          canonical: walk.target,
        });
      case 'unknown':
        return notMeasured(
          'crawl-canonical-chain',
          'Canonical chain leaves the crawled set, so its end is unknown',
          { canonical: walk.target || undefined }
        );
      case 'loop':
        return pass('crawl-canonical-chain', 'Canonical forms a loop - reported by crawl-canonical-loop', {
          path: walk.path,
        });
      case 'dead': {
        const status = pageStatus(walk.info);
        if (refusedToCrawl(walk.info)) {
          return notMeasured(
            'crawl-canonical-chain',
            `The canonical target refused the crawl (HTTP ${status}), so where it leads is unknown`,
            { canonical: walk.target, targetStatus: status },
            'could-not-verify'
          );
        }
        // Only a target that names yet another address looked like a chain
        if (!walk.info.canonical) {
          return pass('crawl-canonical-chain', 'The canonical target names no other canonical', { canonical: walk.target, targetStatus: status });
        }
        return warn('crawl-canonical-chain', `Canonical points to a URL that answers HTTP ${status}`, {
          canonical: walk.target,
          targetStatus: status,
          impact: 'Search engines find no page at the canonical, so they pick one themselves.',
          recommendation: 'Point the canonical at a page that exists: the address of this page, or that of the page it repeats.',
        });
      }
      case 'chain':
        return warn(
          'crawl-canonical-chain',
          'Canonical points to a URL that is itself canonicalized elsewhere',
          {
            canonical: walk.target,
            targetCanonical: walk.targetCanonical,
            chainResolved: walk.resolved,
            impact:
              'Canonical chains dilute the signal and may resolve to a different URL than intended.',
            ...(walk.endStatus !== undefined && { endStatus: walk.endStatus }),
            recommendation:
              walk.endStatus === undefined
                ? `Point the canonical directly at ${advisedAddress(walk.targetCanonical)}.`
                : `The chain ends at an address that answers HTTP ${walk.endStatus}, so correct the canonical of ${advisedAddress(walk.target)} first; then point this one at the page that is left.`,
          }
        );
    }
  },
});
