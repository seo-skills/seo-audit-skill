import type { AssetInfo, AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured, renderRecordMissing } from '../define-rule.js';
import { assetContentLength, partitionBySizeKnown, unsizedReason } from './asset-size.js';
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

    const images = assets.filter(
      (a) => a.resourceType === 'image' && a.statusCode >= 200 && a.statusCode < 300
    );

    const legacy = images.filter(isLegacyFormat);
    const { sized: sizedImages, unsized: unsizedImages } = partitionBySizeKnown(images);
    const oversized = sizedImages
      .filter((a) => (assetContentLength(a) ?? 0) > THRESHOLDS.oversizedBytes)
      .sort((a, b) => (assetContentLength(b) ?? 0) - (assetContentLength(a) ?? 0));

    const details: Record<string, unknown> = {
      imageCount: images.length,
      legacyCount: legacy.length,
      oversizedCount: oversized.length,
      unsizedCount: unsizedImages.length,
      thresholds: THRESHOLDS,
    };

    if (images.length === 0) {
      return pass('perf-image-encoding', 'No images observed during render', details);
    }

    const listUrls = (list: AssetInfo[], withSize: boolean) => {
      const listed = list
        .slice(0, THRESHOLDS.maxListed)
        .map((a) => (withSize ? `${a.url} (${Math.round((assetContentLength(a) ?? 0) / 1024)}KB)` : a.url));
      const suffix = list.length > THRESHOLDS.maxListed ? `, and ${list.length - THRESHOLDS.maxListed} more` : '';
      return listed.join(', ') + suffix;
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
      `${every(images.length, 'image')} ${agree(images.length, 'is', 'are')} reasonably sized and ${agree(images.length, 'uses', 'use')} efficient formats`,
      details
    );
  },
});
