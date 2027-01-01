import type { AuditContext } from '../../types.js';
import { uninspectedRows } from '../../site/resources.js';
import { resourceRequests } from '../../site/resource-requests.js';
import { defineRule, pass, fail, renderRecordMissing } from '../define-rule.js';
import { agree, counted } from '../count.js';

const MAX_LISTED = 20;

export const resourceBrokenRedirectRule = defineRule({
  id: 'redirect-resource-broken',
  name: 'No Broken Resource Redirects',
  description: 'Checks that redirected page resources do not resolve to a 4xx or 5xx status',
  category: 'redirect',
  weight: 12,
  requiresRender: true,
  run: (context: AuditContext) => {
    const assets = context.assets;

    if (!assets) {
      return renderRecordMissing(
        'redirect-resource-broken',
        context,
        'the files the page loads',
        'Rendered page assets not captured - run with --render to measure resource redirects'
      );
    }

    const redirected = resourceRequests(assets).flatMap(({ asset }) => (asset.redirectChain.length > 0 ? [asset] : []));
    const broken = redirected.filter((asset) => asset.statusCode >= 400);

    if (broken.length === 0) {
      const uninspected = uninspectedRows(context.resourceLedger);
      return pass('redirect-resource-broken', `No redirected resources resolve to a broken (4xx/5xx) response${uninspected.suffix}`, {
        assetsChecked: assets.length,
        ...uninspected.details,
        redirectedCount: redirected.length,
      });
    }

    return fail(
      'redirect-resource-broken',
      `${counted(broken.length, 'redirected resource')} ${agree(broken.length, 'resolves', 'resolve')} to a 4xx/5xx status; the redirect destination is broken`,
      {
        brokenCount: broken.length,
        assetsChecked: assets.length,
        resources: broken.slice(0, MAX_LISTED).map((asset) => ({
          url: asset.url,
          resourceType: asset.resourceType,
          finalStatusCode: asset.statusCode,
          chainLength: asset.redirectChain.length,
        })),
        recommendation: 'Update the resource URLs to point directly at a working destination',
      }
    );
  },
});
