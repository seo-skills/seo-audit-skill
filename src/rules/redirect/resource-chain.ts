import type { AuditContext } from '../../types.js';
import { uninspectedRows } from '../../site/resources.js';
import { defineRule, pass, warn, renderRecordMissing } from '../define-rule.js';
import { agree, counted } from '../count.js';

const MAX_LISTED = 20;

export const resourceChainRedirectRule = defineRule({
  id: 'redirect-resource-chain',
  name: 'No Resource Redirect Chains',
  description: 'Checks that page resources do not resolve through multi-hop redirect chains',
  category: 'redirect',
  weight: 8,
  requiresRender: true,
  run: (context: AuditContext) => {
    const assets = context.assets;

    if (!assets) {
      return renderRecordMissing(
        'redirect-resource-chain',
        context,
        'the files the page loads',
        'Rendered page assets not captured - run with --cwv to measure resource redirects'
      );
    }

    const singleHopCount = assets.filter((asset) => asset.redirectChain.length === 1).length;
    const chained = assets.filter((asset) => !asset.redirectLoop && asset.redirectChain.length >= 2);

    if (chained.length === 0) {
      const uninspected = uninspectedRows(context.resourceLedger);
      return pass('redirect-resource-chain', `No multi-hop resource redirect chains detected${uninspected.suffix}`, {
        assetsChecked: assets.length,
        ...uninspected.details,
        singleHopRedirects: singleHopCount,
      });
    }

    return warn(
      'redirect-resource-chain',
      `${counted(chained.length, 'page resource')} ${agree(chained.length, 'resolves', 'resolve')} through redirect chains of 2 or more hops`,
      {
        chainedCount: chained.length,
        assetsChecked: assets.length,
        singleHopRedirects: singleHopCount,
        resources: chained.slice(0, MAX_LISTED).map((asset) => ({
          url: asset.url,
          resourceType: asset.resourceType,
          chainLength: asset.redirectChain.length,
          finalStatusCode: asset.statusCode,
        })),
        recommendation: 'Update the resource URLs to point directly at the final destination',
      }
    );
  },
});
