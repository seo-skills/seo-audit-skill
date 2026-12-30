import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';

/** Limits on the HTML as downloaded, in bytes */
const THRESHOLDS = {
  /** Up to 100 KB passes */
  good: 100 * 1024,
  /** Over 300 KB fails */
  warning: 300 * 1024,
};

/** Below this share of scripts and styles written in the page, its length is what weighs; it picks the advice and nothing else */
const LONG_PAGE_SHARE = 0.2;
const SPLIT = 'little of it is inline scripts and styles, so its length is what weighs: split the page, or load the rest of a long list when it is asked for';

/** What takes most of the HTML when it is neither text nor code; it picks the advice and nothing else */
function heavyPart($: AuditContext['$'], htmlBytes: number): string | null {
  const bytes = (values: readonly (string | undefined)[]): number => values.reduce((sum, value) => sum + Buffer.byteLength(value ?? '', 'utf8'), 0);
  const fields = bytes($('input[type="hidden" i]').toArray().map((el) => el.attribs['value']));
  const embedded = bytes($('img, source, image').toArray().flatMap((el) => Object.values(el.attribs).filter((value) => value.trimStart().startsWith('data:'))));
  if (fields + embedded < htmlBytes / 2) return null;
  const parts = [
    { size: fields, text: `hidden form fields (${formatBytes(fields)}, such as the state a server keeps in the page): keep it on the server` },
    { size: embedded, text: `images embedded as data: addresses (${formatBytes(embedded)}): link them as files` },
  ].filter(({ size }) => size >= htmlBytes / 10).sort((a, b) => b.size - a.size);
  return `most of it is ${parts.map(({ text }) => text).join(', and ')}`;
}

/**
 * Format bytes as a human-readable string
 */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)}KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)}MB`;
}

/**
 * The Brotli level of the estimate, for a response that does not say its size.
 * Servers that compress each answer as it is sent use a low one. What was sent
 * is often within 1% of this, and up to 11% smaller where a CDN compresses harder.
 */
const BROTLI_LEVEL = 3;

type Method = 'measured' | 'received' | 'content-length' | 'brotli' | 'gzip';

/** How an estimated size was come by, to read in the message; a size the server or the render gave has none */
const ESTIMATED_BY: Partial<Record<Method, string>> = {
  brotli: 'with Brotli here, as the server does',
  gzip: 'gzipped here',
};

const sentCompressed = ({ headers }: AuditContext): boolean =>
  (headers['content-encoding'] ?? '').toLowerCase().split(',').some((coding) => /^(?:x-)?gzip$|^(?:br|zstd|deflate)$/.test(coding.trim()));

/** The size a compressed response gave in `Content-Length`; undefined without one, or for one no compression explains */
function sentLength(context: AuditContext): number | undefined {
  if (!sentCompressed(context)) return undefined;
  const { headers, html } = context;
  const written = (headers['content-length'] ?? '').trim();
  const length = /^\d+$/.test(written) ? Number(written) : 0;
  return length > 0 && length < Buffer.byteLength(html, 'utf8') ? length : undefined;
}

/** Whether the response came compressed with Brotli */
const sentAsBrotli = ({ headers }: AuditContext): boolean =>
  (headers['content-encoding'] ?? '').toLowerCase().split(',').some((coding) => coding.trim() === 'br');

/**
 * What the HTML weighs compressed, which is what a visitor downloads: the
 * render's own reading when it received the document compressed, else the
 * bytes the audit's own request received, else the `Content-Length` of a compressed response, else the HTML compressed here, with Brotli when the server answered with it and with
 * gzip otherwise. A server that sends it uncompressed is
 * `perf-text-compression`'s finding and is not charged here again.
 */
function transferSize(context: AuditContext): { bytes: number; method: Method } {
  const { transferBytes, decodedBytes } = context.resourceLedger?.document ?? {};
  if (transferBytes && decodedBytes && transferBytes < decodedBytes) return { bytes: transferBytes, method: 'measured' };
  const { receivedBytes } = context;
  if (receivedBytes && sentCompressed(context) && receivedBytes < Buffer.byteLength(context.html, 'utf8')) return { bytes: receivedBytes, method: 'received' };
  const sent = sentLength(context);
  if (sent !== undefined) return { bytes: sent, method: 'content-length' };
  if (sentAsBrotli(context)) {
    const params = { [constants.BROTLI_PARAM_QUALITY]: BROTLI_LEVEL };
    return { bytes: brotliCompressSync(context.html, { params }).length, method: 'brotli' };
  }
  return { bytes: gzipSync(context.html).length, method: 'gzip' };
}

/**
 * Rule: Check HTML document size (page weight)
 *
 * Judges the HTML as it is downloaded, compressed. The uncompressed size is
 * reported beside it and not judged: every one of 400 real pages was over
 * 100 KB uncompressed, light and heavy alike, so a limit there told nothing
 * apart. What the whole page downloads is `perf-download-weight`'s (with a
 * render), how much of the HTML Googlebot reads `htmlval-size-limit`'s, and
 * how much there is to parse `perf-dom-size`'s.
 */
export const pageWeightRule = defineRule({
  id: 'perf-page-weight',
  name: 'Page Weight',
  description: 'Checks the compressed size of the HTML document against recommended thresholds',
  category: 'perf',
  weight: 8,
  run: (context: AuditContext) => {
    const { $, html } = context;
    const htmlBytes = Buffer.byteLength(html, 'utf8');
    const transfer = transferSize(context);
    const estimatedBy = ESTIMATED_BY[transfer.method];

    // Count external resource references for informational purposes
    const externalScripts = $('script[src]').length;
    const externalStylesheets = $('link[rel="stylesheet"]').length;
    const imageCount = $('img').length;

    // What moving code out of the HTML could take off it; page data and JSON count, for they are written there too
    const inlineBytes = $('script:not([src]), style').toArray().reduce((sum, el) => sum + Buffer.byteLength($(el).text(), 'utf8'), 0);
    const heavy = transfer.bytes > THRESHOLDS.good ? heavyPart($, htmlBytes) : null;
    const isLongPage = inlineBytes < htmlBytes * LONG_PAGE_SHARE;

    const details: Record<string, unknown> = {
      htmlBytes,
      htmlSize: formatBytes(htmlBytes),
      transferBytes: transfer.bytes,
      transferSize: formatBytes(transfer.bytes),
      transferMeasured: estimatedBy === undefined,
      transferMethod: transfer.method,
      externalScripts,
      externalStylesheets,
      imageCount,
      thresholds: {
        good: formatBytes(THRESHOLDS.good),
        warning: formatBytes(THRESHOLDS.warning),
      },
    };
    // 102,407 bytes read "100KB", which is the limit it is over
    const over = [THRESHOLDS.good, THRESHOLDS.warning].some((limit) => transfer.bytes > limit && formatBytes(transfer.bytes) === formatBytes(limit)) ? 'just over ' : '';
    const size = estimatedBy === undefined
      ? `HTML document is ${over}${formatBytes(transfer.bytes)} compressed, ${formatBytes(htmlBytes)} uncompressed`
      : `HTML document is an estimated ${over}${formatBytes(transfer.bytes)} compressed (${estimatedBy}, not measured on the network), ${formatBytes(htmlBytes)} uncompressed`;

    if (transfer.bytes > THRESHOLDS.warning) {
      return fail(
        'perf-page-weight',
        `${size} (recommended: at most ${formatBytes(THRESHOLDS.good)} compressed) — ${heavy ?? (isLongPage ? SPLIT : 'consider reducing inline content, splitting pages, or lazy loading')}`,
        { ...details, inlineBytes }
      );
    }

    if (transfer.bytes > THRESHOLDS.good) {
      return warn(
        'perf-page-weight',
        `${size} (recommended: at most ${formatBytes(THRESHOLDS.good)} compressed) — ${heavy ?? (isLongPage ? SPLIT : 'consider externalizing inline resources')}`,
        { ...details, inlineBytes }
      );
    }

    return pass('perf-page-weight', `${size} — within optimal range`, details);
  },
});
