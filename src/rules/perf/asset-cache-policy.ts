import type { AssetInfo, AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn, renderRecordMissing } from '../define-rule.js';
import {
  CACHEABLE_TYPES,
  cacheLifetimeSeconds,
  fromNetwork,
  hasShortCacheLifetime,
  MIN_CACHE_LIFETIME_SECONDS,
  optsOutOfLongCaching,
  revalidatesEveryUse,
  sameSite,
} from '../../site/resources.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { agree, counted, every } from '../count.js';

const DAY_SECONDS = 24 * 60 * 60;

const THRESHOLDS = {
  /** 30 days: Chrome's "Use efficient cache lifetimes" (see MIN_CACHE_LIFETIME_SECONDS) */
  minMaxAgeSeconds: MIN_CACHE_LIFETIME_SECONDS,
  maxListed: 5,
};

/** How the lifetime was stated, for the message */
function lifetimeLabel(asset: AssetInfo, seconds: number): string {
  if (seconds < 0) return 'no cache lifetime';
  const cacheControl = asset.headers['cache-control'] ?? '';
  if (/(?:^|,)\s*no-cache/i.test(cacheControl)) return 'no-cache';
  if (/max-age/i.test(cacheControl)) return `max-age=${seconds}s`;
  return `expires after ${seconds}s`;
}

/** Added to a page by Cloudflare on its way to the visitor, not by the site; `/cdn-cgi/image/` is the site's own picture, resized */
function isAddedByCdn(url: string): boolean {
  const { hostname, pathname } = new URL(url);
  return /^\/cdn-cgi\/(?!image)/.test(pathname) || hostname === 'static.cloudflareinsights.com';
}

/**
 * A request another domain counts a visit with, not a file: an image address
 * with a query and no file name, on a path or host named for it
 * (`/collect?…`, `/pixel/?…`, `/generate_204?…`). A script is a file all the same.
 */
function isMeasurement({ url, resourceType }: AssetInfo, pageUrl: string): boolean {
  if (resourceType !== 'image' || !URL.canParse(url) || sameSite(url, pageUrl)) return false;
  const { hostname, pathname, search } = new URL(url);
  // Google Tag Manager reports how a container ran to `/a?id=GTM-…`
  if (hostname === 'www.googletagmanager.com' && pathname === '/a') return true;
  if (search === '' || /\.[a-z\d]{2,5}\/?$/i.test(pathname)) return false;
  return /(?:^|[/_-])(?:collect|pixel|px|spx|tr|generate_204|\w*sync\w*)(?=[/_-]|$)/i.test(pathname) || /^(?:px|pixel|\w*sync)\./i.test(hostname);
}

/** Whose the listed files are, where the site does not set their headers; empty when all are its own */
function whoseTheyAre(urls: string[], pageUrl: string): { note: string; cdn: number; others: number } {
  const known = urls.filter((url) => URL.canParse(url));
  const cdn = known.filter(isAddedByCdn).length;
  const others = known.filter((url) => !isAddedByCdn(url) && !sameSite(url, pageUrl)).length;
  const parts = [
    cdn > 0 && `${cdn} ${agree(cdn, 'is', 'are')} added by the CDN (Cloudflare)`,
    others > 0 && `${others} ${agree(others, 'comes', 'come')} from another domain (if you run that server, set the header there)`,
  ].filter(Boolean);
  if (parts.length === 0) return { note: '', cdn, others };
  const all = cdn + others === urls.length;
  return { note: `; ${all ? '' : 'of these: '}${parts.join(' and ')}, where ${agree(cdn + others, 'its', 'their')} owner sets the header`, cdn, others };
}

/**
 * Stylesheets, scripts, images, fonts and media rarely change between
 * deploys, so they should be reusable from cache for at least 30 days: a
 * Cache-Control max-age, or an Expires date that far after the response's
 * Date (RFC 9111 §4.2.1). A file that states no lifetime is left to the
 * browser's heuristic, which MDN describes as about a tenth of the time since
 * Last-Modified, so repeat visits may ask for it again. A file sent with
 * no-cache, no-store, must-revalidate or private has opted out on purpose and
 * is not judged, unless no-cache or must-revalidate is all it says and its name
 * carries a content hash: that file never changes, so asking for it again
 * gains nothing (`optsOutOfLongCaching`). A request another domain only counts
 * a visit with is no static asset. Only assets observed during a rendered page load can be
 * checked, so the rule is not measured without render data.
 */
export const assetCachePolicyRule = defineRule({
  id: 'perf-asset-cache-policy',
  name: 'Static Asset Cache Policy',
  description:
    'Checks that static assets (CSS, JS, images, fonts, media) can be reused from cache for at least 30 days (Cache-Control max-age, or Expires); files that opt out with no-cache, no-store, must-revalidate or private are not judged, except files named by a content hash that are only sent with no-cache or must-revalidate',
  category: 'perf',
  weight: 6,
  requiresRender: true,
  run: (context: AuditContext) => {
    const { assets } = context;
    const now = context.now ?? Date.now();

    if (!assets) {
      return renderRecordMissing(
        'perf-asset-cache-policy',
        context,
        'the files the page loads',
        'Could not measure static asset cache policies — page was not rendered',
        { reason: 'Asset data not available' }
      );
    }

    const pageUrl = finalUrlOf(context);
    const received = assets.filter(
      (a) => fromNetwork(a) && CACHEABLE_TYPES.has(a.resourceType) && a.statusCode >= 200 && a.statusCode < 300
    );
    const staticAssets = received.filter((a) => !isMeasurement(a, pageUrl));
    const measurements = received.length - staticAssets.length;
    const optedOut = staticAssets.filter(optsOutOfLongCaching);

    const offenders = staticAssets
      .filter((a) => hasShortCacheLifetime(a, now))
      .map((a) => {
        const maxAge = cacheLifetimeSeconds(a, now);
        return { url: a.url, maxAge, label: lifetimeLabel(a, maxAge), hashed: revalidatesEveryUse(a), own: sameSite(a.url, pageUrl) };
      })
      // The site's own first; in each part no lifetime at all, then the shortest
      .sort((a, b) => Number(b.own) - Number(a.own) || a.maxAge - b.maxAge);

    // Only a file named by a content hash is judged although it revalidates
    const hashed = offenders.filter((o) => o.hashed).length;

    const details: Record<string, unknown> = {
      staticAssetCount: staticAssets.length,
      uncachedCount: offenders.length,
      optedOutCount: optedOut.length,
      ...(measurements > 0 && { measurementRequests: measurements }),
      ...(hashed > 0 && { hashedRevalidatedCount: hashed }),
      thresholds: THRESHOLDS,
    };

    if (staticAssets.length === 0) {
      return pass('perf-asset-cache-policy', 'No static assets observed during render', details);
    }

    const judged = staticAssets.length - optedOut.length;
    const optedOutNote = optedOut.length > 0 ? `; ${optedOut.length} sent with no-cache, no-store, must-revalidate or private not judged` : '';

    if (offenders.length > 0) {
      const listed = offenders.slice(0, THRESHOLDS.maxListed).map((o) => `${o.url} (${o.label})`);
      const suffix = offenders.length > THRESHOLDS.maxListed ? `, and ${offenders.length - THRESHOLDS.maxListed} more` : '';
      const hashedNote =
        hashed > 0
          ? `; ${hashed} of them ${agree(hashed, 'has', 'have')} a content hash in the name and ${agree(hashed, 'is', 'are')} still checked with the server on every use: send max-age=31536000, immutable`
          : '';
      const owners = whoseTheyAre(offenders.map((o) => o.url), pageUrl);
      // The site can neither set their headers nor host them itself
      if (owners.cdn === offenders.length) {
        return notMeasured(
          'perf-asset-cache-policy',
          `Every file of the page that is kept for less than ${THRESHOLDS.minMaxAgeSeconds / DAY_SECONDS} days is added by the CDN (Cloudflare), which sets its header: ${listed.join(', ')}${suffix}${optedOutNote}`,
          {
            ...details,
            offenders: offenders.map((o) => o.url),
            addedByCdnCount: owners.cdn,
            recommendation: 'Nothing to set on this server. Switch off the CDN feature that adds a file if you do not use it.',
          },
          'not-applicable'
        );
      }
      return warn(
        'perf-asset-cache-policy',
        `${offenders.length} of ${counted(judged, 'static asset')} can be reused from cache for less than ${THRESHOLDS.minMaxAgeSeconds / DAY_SECONDS} days: ${listed.join(', ')}${suffix}${owners.note}${hashedNote}${optedOutNote}`,
        {
          ...details,
          offenders: offenders.map((o) => o.url),
          ...(owners.cdn > 0 && { addedByCdnCount: owners.cdn }),
          ...(owners.others > 0 && { otherDomainCount: owners.others }),
          ...(owners.cdn + owners.others === offenders.length && {
            recommendation: "Nothing to set on this domain's server. If you run the other domain, set the header there; if not, host its file yourself only if its owner allows it. Switch off the CDN feature that adds a file if you do not use it.",
          }),
        }
      );
    }

    return pass(
      'perf-asset-cache-policy',
      judged === 0
        ? `${every(staticAssets.length, 'static asset')} ${agree(staticAssets.length, 'opts', 'opt')} out of long caching (no-cache, no-store, must-revalidate or private)`
        : `${every(judged, 'static asset')} ${agree(judged, 'is', 'are')} cacheable for at least ${THRESHOLDS.minMaxAgeSeconds / DAY_SECONDS} days${optedOutNote}`,
      details
    );
  },
});
