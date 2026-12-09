import type { AssetInfo, AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { assetContentLength, partitionBySizeKnown, unsizedReason } from './asset-size.js';

const THRESHOLDS = {
  minSizeBytes: 2048,
  maxListed: 5,
};

function isTextAsset(asset: AssetInfo): boolean {
  if (asset.resourceType === 'stylesheet' || asset.resourceType === 'script') return true;
  const contentType = asset.headers['content-type'] || '';
  return contentType.startsWith('text/') || /javascript|json|xml|svg/.test(contentType);
}

function isCompressed(asset: AssetInfo): boolean {
  const encoding = asset.headers['content-encoding'] || '';
  return /gzip|br|deflate|zstd/i.test(encoding);
}

export const assetCompressionRule = defineRule({
  id: 'perf-asset-compression',
  name: 'Text Asset Compression',
  description:
    'Checks that text-based assets over 2KB are served with gzip or Brotli compression',
  category: 'perf',
  weight: 6,
  requiresRender: true,
  run: (context: AuditContext) => {
    const { assets } = context;

    if (!assets) {
      return notMeasured(
        'perf-asset-compression',
        'Could not measure text compression of assets — page was not rendered',
        { reason: 'Asset data not available' }
      );
    }

    const candidates = assets.filter(
      (a) => a.statusCode >= 200 && a.statusCode < 300 && isTextAsset(a) && !isCompressed(a)
    );
    const { sized, unsized } = partitionBySizeKnown(candidates);

    const uncompressed = sized
      .filter((a) => (assetContentLength(a) ?? 0) > THRESHOLDS.minSizeBytes)
      .sort((a, b) => (assetContentLength(b) ?? 0) - (assetContentLength(a) ?? 0));

    const details: Record<string, unknown> = {
      assetCount: assets.length,
      uncompressedCount: uncompressed.length,
      unsizedCount: unsized.length,
      thresholds: THRESHOLDS,
    };

    if (uncompressed.length > 0) {
      const listed = uncompressed
        .slice(0, THRESHOLDS.maxListed)
        .map((a) => `${a.url} (${assetContentLength(a)} bytes)`);
      const suffix =
        uncompressed.length > THRESHOLDS.maxListed
          ? `, and ${uncompressed.length - THRESHOLDS.maxListed} more`
          : '';
      const unsizedNote =
        unsized.length > 0 ? `; additionally, ${unsizedReason(unsized.length, 'text asset')}` : '';
      return warn(
        'perf-asset-compression',
        `${uncompressed.length} text asset(s) served without compression: ${listed.join(', ')}${suffix}${unsizedNote}`,
        { ...details, uncompressed: uncompressed.map((a) => a.url) }
      );
    }

    if (unsized.length > 0) {
      return notMeasured(
        'perf-asset-compression',
        `Could not confirm text compression — ${unsizedReason(unsized.length, 'uncompressed text asset')}`,
        { ...details, unsized: unsized.map((a) => a.url) }
      );
    }

    return pass(
      'perf-asset-compression',
      'All sizable text assets are served with compression',
      details
    );
  },
});
