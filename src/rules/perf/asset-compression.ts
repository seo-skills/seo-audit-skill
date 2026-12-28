import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured, renderRecordMissing } from '../define-rule.js';
import { unsizedReason } from './asset-size.js';
import { decodedSize, fromNetwork, isCompressed, isTextAsset, MIN_COMPRESSIBLE_BYTES } from '../../site/resources.js';
import { counted } from '../count.js';

const THRESHOLDS = {
  minSizeBytes: MIN_COMPRESSIBLE_BYTES,
  maxListed: 5,
};

/**
 * Text resources (CSS, JavaScript, JSON, SVG) compress well and should be
 * served with gzip or Brotli. Assets observed uncompressed above 2KB waste
 * bandwidth on every load. The size is the browser's own count of the
 * decoded body where the render reported it, else `content-length`. Only
 * assets observed during a rendered page load can be checked, so the rule is
 * not measured without render data.
 */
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
      return renderRecordMissing(
        'perf-asset-compression',
        context,
        'the files the page loads',
        'Could not measure text compression of assets — page was not rendered',
        { reason: 'Asset data not available' }
      );
    }

    const candidates = assets.filter(
      (a) => fromNetwork(a) && a.statusCode >= 200 && a.statusCode < 300 && isTextAsset(a) && !isCompressed(a)
    );
    const sized = candidates.filter((a) => decodedSize(a) !== null);
    const unsized = candidates.filter((a) => decodedSize(a) === null);

    const uncompressed = sized
      .filter((a) => (decodedSize(a) ?? 0) > THRESHOLDS.minSizeBytes)
      .sort((a, b) => (decodedSize(b) ?? 0) - (decodedSize(a) ?? 0));

    const details: Record<string, unknown> = {
      assetCount: assets.length,
      uncompressedCount: uncompressed.length,
      unsizedCount: unsized.length,
      thresholds: THRESHOLDS,
    };

    if (uncompressed.length > 0) {
      const listed = uncompressed
        .slice(0, THRESHOLDS.maxListed)
        .map((a) => `${a.url} (${decodedSize(a)} bytes)`);
      const suffix =
        uncompressed.length > THRESHOLDS.maxListed
          ? `, and ${uncompressed.length - THRESHOLDS.maxListed} more`
          : '';
      const unsizedNote =
        unsized.length > 0 ? `; additionally, ${unsizedReason(unsized.length, 'text asset')}` : '';
      return warn(
        'perf-asset-compression',
        `${counted(uncompressed.length, 'text asset')} served without compression: ${listed.join(', ')}${suffix}${unsizedNote}`,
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
