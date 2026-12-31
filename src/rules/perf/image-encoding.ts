import type { AssetInfo, AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured, renderRecordMissing } from '../define-rule.js';
import { assetContentLength, unsizedReason } from './asset-size.js';
import { fromNetwork, sameSite } from '../../site/resources.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { agree, counted, every } from '../count.js';

const THRESHOLDS = {
  oversizedBytes: 100 * 1024,
  maxListed: 5,
};

const LEGACY_CONTENT_TYPES = new Set(['image/bmp', 'image/x-ms-bmp', 'image/tiff']);

const LEGACY_EXTENSION = /\.(bmp|tiff?)$/i;

function isLegacyFormat(asset: AssetInfo): boolean {
  const contentType = (asset.headers['content-type'] || '').split(';')[0].trim();
  if (LEGACY_CONTENT_TYPES.has(contentType)) return true;
  return LEGACY_EXTENSION.test(asset.url.split('?')[0]);
}

/**
 * The image's size as sent: `content-length`, or the bytes the browser counted
 * when the server stated none (chunked, HTTP/2). Null when neither is known;
 * a count of 0 is an image from the browser's own cache.
 */
function encodedSize(asset: AssetInfo): number | null {
  return assetContentLength(asset) ?? (asset.transferBytes || null);
}

/** Hosts that serve nothing but the pictures of adverts: who runs the site neither picks nor can change them */
export const AD_SERVERS = /(?:^|\.)(?:googlesyndication\.com|doubleclick\.net|2mdn\.net|adnxs\.com|criteo\.net)$/i;
const hostOf = (url: string): string => (URL.canParse(url) ? new URL(url).hostname : '');
const isAdvert = ({ url }: AssetInfo): boolean => AD_SERVERS.test(hostOf(url));

/** One row per file: a page can ask for the same image twice */
function oncePerUrl(assets: AssetInfo[]): AssetInfo[] {
  const byUrl = new Map<string, AssetInfo>();
  for (const asset of assets) {
    const kept = byUrl.get(asset.url);
    if (!kept || (encodedSize(asset) ?? -1) > (encodedSize(kept) ?? -1)) byUrl.set(asset.url, asset);
  }
  return [...byUrl.values()];
}

export const imageEncodingRule = defineRule({
  id: 'perf-image-encoding',
  name: 'Efficient Image Encoding',
  description:
    'Checks rendered images for oversized transfers (>100KB) and legacy formats (BMP/TIFF)',
  category: 'perf',
  weight: 6,
  requiresRender: true,
  run: (context: AuditContext) => {
    const { assets } = context;

    if (!assets) {
      return renderRecordMissing(
        'perf-image-encoding',
        context,
        'the files the page loads',
        'Could not measure image encoding — page was not rendered',
        { reason: 'Asset data not available' }
      );
    }

    const received = oncePerUrl(
      assets.filter((a) => a.resourceType === 'image' && fromNetwork(a) && a.statusCode >= 200 && a.statusCode < 300)
    );
    const images = received.filter((a) => !isAdvert(a));
    const adverts = received.length - images.length;

    const legacy = images.filter(isLegacyFormat);
    const sizedImages = images.filter((a) => encodedSize(a) !== null);
    const unsizedImages = images.filter((a) => encodedSize(a) === null);
    const oversized = sizedImages
      .filter((a) => (encodedSize(a) ?? 0) > THRESHOLDS.oversizedBytes)
      .sort((a, b) => (encodedSize(b) ?? 0) - (encodedSize(a) ?? 0));

    const details: Record<string, unknown> = {
      imageCount: images.length,
      legacyCount: legacy.length,
      oversizedCount: oversized.length,
      unsizedCount: unsizedImages.length,
      ...(adverts > 0 && { advertImages: adverts }),
      thresholds: THRESHOLDS,
    };

    if (images.length === 0) {
      return pass('perf-image-encoding', adverts > 0 ? 'The only images the render received are adverts, which their server encodes' : 'No images observed during render', details);
    }

    const listUrls = (list: AssetInfo[], withSize: boolean) => {
      const listed = list
        .slice(0, THRESHOLDS.maxListed)
        .map((a) => (withSize ? `${a.url} (${Math.round((encodedSize(a) ?? 0) / 1024)}KB)` : a.url));
      const suffix = list.length > THRESHOLDS.maxListed ? `, and ${list.length - THRESHOLDS.maxListed} more` : '';
      const elsewhere = list.filter((a) => !sameSite(a.url, finalUrlOf(context)));
      const hosts = [...new Set(elsewhere.map((a) => hostOf(a.url)))];
      const hostNote =
        elsewhere.length > 0
          ? `; ${elsewhere.length === list.length ? '' : `${elsewhere.length} of them `}${agree(elsewhere.length, 'comes', 'come')} from another domain (${hosts.slice(0, 3).join(', ')}${hosts.length > 3 ? ', …' : ''}), where ${agree(elsewhere.length, 'it is', 'they are')} encoded`
          : '';
      return listed.join(', ') + suffix + hostNote;
    };

    if (legacy.length > 0) {
      const oversizedNote =
        oversized.length > 0 ? `; ${counted(oversized.length, 'image')} also ${agree(oversized.length, 'exceeds', 'exceed')} 100KB: ${listUrls(oversized, true)}` : '';
      return fail(
        'perf-image-encoding',
        `${counted(legacy.length, 'image')} ${agree(legacy.length, 'uses', 'use')} legacy formats (BMP/TIFF) — replace with WebP or AVIF: ${listUrls(legacy, false)}${oversizedNote}`,
        {
          ...details,
          legacy: legacy.map((a) => a.url),
          oversized: oversized.map((a) => a.url),
        }
      );
    }

    if (oversized.length > 0) {
      return warn(
        'perf-image-encoding',
        `${counted(oversized.length, 'image')} transferred over 100KB: ${listUrls(oversized, true)}`,
        { ...details, oversized: oversized.map((a) => a.url) }
      );
    }

    if (unsizedImages.length > 0) {
      return notMeasured(
        'perf-image-encoding',
        `No legacy image formats found, but transfer size could not be confirmed — ${unsizedReason(unsizedImages.length, 'image')}`,
        { ...details, unsized: unsizedImages.map((a) => a.url) }
      );
    }

    return pass(
      'perf-image-encoding',
      `${every(images.length, 'image')} ${agree(images.length, 'is', 'are')} under 100KB, and none is a BMP or TIFF`,
      details
    );
  },
});
