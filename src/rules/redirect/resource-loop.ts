import type { AuditContext } from '../../types.js';
import { uninspectedRows } from '../../site/resources.js';
import { defineRule, pass, fail, renderRecordMissing } from '../define-rule.js';
import { agree, counted } from '../count.js';

const MAX_LISTED = 20;

export const resourceLoopRedirectRule = defineRule({
  id: 'redirect-resource-loop',
  name: 'No Resource Redirect Loops',
  description: 'Checks that page resources are not caught in redirect loops',
  category: 'redirect',
  weight: 12,
  requiresRender: true,
  run: (context: AuditContext) => {
    const assets = context.assets;

    if (!assets) {
      return renderRecordMissing(
        'redirect-resource-loop',
        context,
        'the files the page loads',
        'Rendered page assets not captured - run with --cwv to measure resource redirects'
      );
    }

    const looping = assets.filter((asset) => asset.redirectLoop);

    if (looping.length === 0) {
      const uninspected = uninspectedRows(context.resourceLedger);
      return pass('redirect-resource-loop', `No resource redirect loops detected${uninspected.suffix}`, {
        assetsChecked: assets.length,
        ...uninspected.details,
      });
    }

    return fail(
      'redirect-resource-loop',
      `${counted(looping.length, 'page resource')} ${agree(looping.length, 'is', 'are')} caught in a redirect loop and never ${agree(looping.length, 'resolves', 'resolve')}`,
      {
        loopCount: looping.length,
        assetsChecked: assets.length,
        resources: looping.slice(0, MAX_LISTED).map((asset) => ({
          url: asset.url,
          resourceType: asset.resourceType,
          chainLength: asset.redirectChain.length,
        })),
        recommendation: 'Fix the redirect target so the chain resolves to a final resource instead of looping',
      }
    );
  },
});
