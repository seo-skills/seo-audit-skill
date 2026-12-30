import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured, renderRecordMissing } from '../define-rule.js';
import { unsizedReason } from './asset-size.js';
import { decodedSize, isUncompressedText, MIN_COMPRESSIBLE_BYTES, sameSite } from '../../site/resources.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { agree, counted } from '../count.js';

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
 *
 * A file is counted once however often the page asked for it. One of another
 * domain is counted apart, because its server is not the site's to set up.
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

    // One entry per address: of its answers, the largest that has a size
    const byUrl = new Map<string, (typeof assets)[number]>();
    for (const asset of assets.filter(isUncompressedText)) {
      const known = byUrl.get(asset.url);
      if (!known || (decodedSize(asset) ?? -1) > (decodedSize(known) ?? -1)) byUrl.set(asset.url, asset);
    }
    const candidates = [...byUrl.values()];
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
      const others = uncompressed.filter((a) => !sameSite(a.url, finalUrlOf(context))).length;
      const ownersNote =
        others > 0
          ? `; ${others === uncompressed.length ? '' : `${others} of them `}${agree(others, 'comes', 'come')} from another domain, whose own server has to compress ${agree(others, 'it', 'them')}`
          : '';
      return warn(
        'perf-asset-compression',
        `${counted(uncompressed.length, 'text asset')} served without compression: ${listed.join(', ')}${suffix}${ownersNote}${unsizedNote}`,
        {
          ...details,
          uncompressed: uncompressed.map((a) => a.url),
          ...(others > 0 && { otherDomainCount: others }),
          ...(others === uncompressed.length && {
            recommendation: 'The server to change is the one of the other domain. If you run it, turn on gzip or Brotli there; if not, tell its owner, or do without the file.',
          }),
        }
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
