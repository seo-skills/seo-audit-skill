import type { AssetInfo, AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';

const THRESHOLDS = {
  minMaxAgeSeconds: 3600,
  maxListed: 5,
};

const STATIC_TYPES = new Set(['stylesheet', 'script', 'image', 'font']);

function parseMaxAge(cacheControl: string): number {
  const match = cacheControl.match(/max-age\s*=\s*(\d+)/i);
  return match ? parseInt(match[1], 10) : -1;
}

function cacheLifetimeSeconds(asset: AssetInfo): number {
  const cacheControl = asset.headers['cache-control'];
  if (!cacheControl) return -1;
  return parseMaxAge(cacheControl);
}

export const assetCachePolicyRule = defineRule({
  id: 'perf-asset-cache-policy',
  name: 'Static Asset Cache Policy',
  description:
    'Checks that static assets (CSS, JS, images, fonts) carry a cache-control max-age of at least 1 hour',
  category: 'perf',
  weight: 6,
  requiresRender: true,
  run: (context: AuditContext) => {
    const { assets } = context;

    if (!assets) {
      return notMeasured(
        'perf-asset-cache-policy',
        'Could not measure static asset cache policies — page was not rendered',
        { reason: 'Asset data not available' }
      );
    }

    const staticAssets = assets.filter(
      (a) => STATIC_TYPES.has(a.resourceType) && a.statusCode >= 200 && a.statusCode < 300
    );

    const offenders = staticAssets
      .map((a) => ({ url: a.url, maxAge: cacheLifetimeSeconds(a) }))
      .filter((a) => a.maxAge < THRESHOLDS.minMaxAgeSeconds)
      .sort((a, b) => a.maxAge - b.maxAge);

    const details: Record<string, unknown> = {
      staticAssetCount: staticAssets.length,
      uncachedCount: offenders.length,
      thresholds: THRESHOLDS,
    };

    if (staticAssets.length === 0) {
      return pass('perf-asset-cache-policy', 'No static assets observed during render', details);
    }

    if (offenders.length > 0) {
      const listed = offenders.slice(0, THRESHOLDS.maxListed).map((o) =>
        o.maxAge < 0 ? `${o.url} (no cache-control)` : `${o.url} (max-age=${o.maxAge}s)`
      );
      const suffix = offenders.length > THRESHOLDS.maxListed ? `, and ${offenders.length - THRESHOLDS.maxListed} more` : '';
      return warn(
        'perf-asset-cache-policy',
        `${offenders.length} of ${staticAssets.length} static asset(s) lack an efficient cache policy: ${listed.join(', ')}${suffix}`,
        { ...details, offenders: offenders.map((o) => o.url) }
      );
    }

    return pass(
      'perf-asset-cache-policy',
      `All ${staticAssets.length} static asset(s) are cacheable for at least ${THRESHOLDS.minMaxAgeSeconds / 3600}h`,
      details
    );
  },
});
