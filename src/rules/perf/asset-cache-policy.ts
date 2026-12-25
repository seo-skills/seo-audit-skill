import type { AssetInfo, AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { cacheLifetimeSeconds, MIN_CACHE_LIFETIME_SECONDS, STATIC_TYPES } from '../../site/resources.js';

const THRESHOLDS = {
  minMaxAgeSeconds: MIN_CACHE_LIFETIME_SECONDS,
  maxListed: 5,
};

/** How the lifetime was stated, for the message */
function lifetimeLabel(asset: AssetInfo, seconds: number): string {
  if (seconds < 0) return 'no cache lifetime';
  const cacheControl = asset.headers['cache-control'] ?? '';
  const refusal = cacheControl.match(/no-store|no-cache/i);
  if (refusal) return refusal[0].toLowerCase();
  if (/max-age/i.test(cacheControl)) return `max-age=${seconds}s`;
  return `expires after ${seconds}s`;
}

/**
 * Stylesheets, scripts, images, and fonts rarely change between deploys, so
 * they should be reusable from cache for at least one hour: a Cache-Control
 * max-age, or an Expires date that far after the response's Date (RFC 9111
 * §4.2.1). Assets without one are re-downloaded on every repeat visit. Only assets observed
 * during a rendered page load can be checked, so the rule is not measured
 * without render data.
 */
export const assetCachePolicyRule = defineRule({
  id: 'perf-asset-cache-policy',
  name: 'Static Asset Cache Policy',
  description:
    'Checks that static assets (CSS, JS, images, fonts) can be reused from cache for at least 1 hour (Cache-Control max-age, or Expires)',
  category: 'perf',
  weight: 6,
  requiresRender: true,
  run: (context: AuditContext) => {
    const { assets } = context;
    const now = context.now ?? Date.now();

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
      .map((a) => {
        const maxAge = cacheLifetimeSeconds(a, now);
        return { url: a.url, maxAge, label: lifetimeLabel(a, maxAge) };
      })
      .filter((a) => a.maxAge < THRESHOLDS.minMaxAgeSeconds)
      // Worst first: no lifetime at all, then the shortest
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
      const listed = offenders.slice(0, THRESHOLDS.maxListed).map((o) => `${o.url} (${o.label})`);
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
