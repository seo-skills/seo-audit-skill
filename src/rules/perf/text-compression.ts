import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { MIN_COMPRESSIBLE_BYTES } from '../../site/resources.js';

/**
 * Supported compression encodings
 */
const SUPPORTED_ENCODINGS = ['gzip', 'br', 'deflate', 'zstd'] as const;

/**
 * Rule: Check if response uses text compression
 *
 * Text compression (gzip, Brotli, deflate, zstd) significantly reduces
 * transfer size, improving page load time. Most modern servers and CDNs
 * support at least gzip; Brotli offers ~15-20% better compression. A response
 * of 2 KB or less, a verification file or a bare notice, has next to nothing
 * to save: the limit perf-asset-compression has for a file.
 */
export const textCompressionRule = defineRule({
  id: 'perf-text-compression',
  name: 'Text Compression',
  description: 'Checks if the response uses text compression (gzip, br, deflate, zstd)',
  category: 'perf',
  weight: 8,
  run: (context: AuditContext) => {
    const encoding = (context.headers['content-encoding'] || '').toLowerCase().trim();

    const details: Record<string, unknown> = {
      contentEncoding: encoding || 'none',
      supportedEncodings: [...SUPPORTED_ENCODINGS],
    };

    const bytes = Buffer.byteLength(context.html, 'utf8');
    if (!encoding && bytes <= MIN_COMPRESSIBLE_BYTES) {
      return pass('perf-text-compression', `The response is not compressed, and at ${bytes.toLocaleString('en-US')} bytes has next to nothing to save`, { ...details, bytes });
    }

    if (!encoding) {
      return warn(
        'perf-text-compression',
        'No text compression detected — page may load slowly without gzip or Brotli',
        details
      );
    }

    // Check if any supported encoding is present (content-encoding can have multiple values)
    const encodingParts = encoding.split(',').map((e) => e.trim());
    const matchedEncoding = encodingParts.find((e) =>
      SUPPORTED_ENCODINGS.some((supported) => e === supported)
    );

    if (matchedEncoding) {
      return pass(
        'perf-text-compression',
        `Text compression enabled (${matchedEncoding})`,
        { ...details, detectedEncoding: matchedEncoding }
      );
    }

    return warn(
      'perf-text-compression',
      `Unrecognized content-encoding "${encoding}" — expected gzip, br, deflate, or zstd`,
      details
    );
  },
});
