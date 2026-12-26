import type { AuditContext } from '../../types.js';
import { charsetOf, encodingOf, metaCharsetOf } from '../../net/decode.js';
import { countedUnder, defineRule, pass, warn, fail } from '../define-rule.js';

/**
 * Rule: Validate Content-Type header
 *
 * Checks that:
 * - Content-Type header exists
 * - MIME type is text/html
 * - Charset is specified (utf-8 preferred)
 */
/**
 * Charset from a <meta charset> or <meta http-equiv="content-type"> in the
 * first 1,024 bytes, the window the HTML encoding sniffing algorithm scans.
 * A declaration further in is too late for the browser to use.
 */
const prescanMetaCharset = (html: string): string | undefined =>
  metaCharsetOf(Buffer.from(html, 'utf8').subarray(0, 1024).toString('latin1'));

export const mimeTypeRule = defineRule({
  id: 'content-mime-type',
  name: 'MIME Type Validation',
  description: 'Validates Content-Type header for correct MIME type and charset',
  category: 'content',
  weight: 5,
  run: async (context: AuditContext) => {
    const { headers, html } = context;

    // Get Content-Type header (case-insensitive)
    const contentType =
      headers['content-type'] ||
      headers['Content-Type'] ||
      headers['CONTENT-TYPE'];

    if (!contentType) {
      return fail('content-mime-type', 'Missing Content-Type header', {
        header: null,
        recommendation: 'Configure your server to send the Content-Type header with every response',
        impact: 'Missing Content-Type can cause browsers to misinterpret the document type',
      });
    }

    // Parse Content-Type value
    const parts = contentType.toLowerCase().split(';').map((s) => s.trim());
    const mimeType = parts[0];

    // Check MIME type
    if (!mimeType.includes('text/html') && !mimeType.includes('application/xhtml+xml')) {
      return fail('content-mime-type', `Incorrect MIME type: ${mimeType}`, {
        header: contentType,
        mimeType,
        expectedMimeTypes: ['text/html', 'application/xhtml+xml'],
        recommendation: 'HTML pages should be served with text/html or application/xhtml+xml MIME type',
        impact: 'Incorrect MIME types can break page rendering and confuse search engine crawlers',
      });
    }

    // Check for charset: the header, or failing that a <meta> declaration the
    // browser's encoding prescan reads (the first 1,024 bytes)
    const headerCharset = charsetOf(contentType);
    const written = prescanMetaCharset(html);
    const metaCharset = headerCharset ? undefined : written;
    const charset = headerCharset ?? metaCharset;
    const charsetSource = headerCharset ? 'header' : metaCharset ? 'meta' : null;

    // A <meta> past the first 1,024 bytes is late, and this rule's finding; with
    // no declaration anywhere, htmlval-missing-charset has already failed the page
    if (!charset && context.$('meta[charset], meta[http-equiv="content-type" i][content*="charset" i]').length === 0) {
      return countedUnder('content-mime-type', 'htmlval-missing-charset', 'No charset is declared in the Content-Type header or the HTML', {
        header: contentType,
        mimeType,
        charset: null,
      });
    }

    if (!charset) {
      return warn('content-mime-type', 'Content-Type header missing charset specification', {
        header: contentType,
        mimeType,
        charset: null,
        recommendation: 'Add charset=utf-8 to Content-Type header: "text/html; charset=utf-8"',
        impact: 'Missing charset can cause character encoding issues for international content',
      });
    }

    // Check charset value
    const encoding = encodingOf(charset);
    if (encoding === null) {
      return warn('content-mime-type', `Unknown charset "${charset}": no browser knows it, and the page was read as ${context.encoding?.name ?? 'utf-8'}`, {
        header: contentType,
        mimeType,
        charset,
        charsetSource,
        readAs: context.encoding?.name ?? 'utf-8',
        recommendation: 'Declare the encoding the page is saved in, best UTF-8: "text/html; charset=utf-8"',
        impact: 'Browsers ignore the declaration and guess, so letters outside English may be garbled',
      });
    }
    const isUtf8 = encoding === 'utf-8';

    if (!isUtf8) {
      return warn(
        'content-mime-type',
        `Non-UTF-8 charset detected: ${charset}`,
        {
          header: contentType,
          mimeType,
          charset,
          charsetSource,
          recommendation: 'Use UTF-8 encoding for maximum compatibility: "text/html; charset=utf-8"',
          impact: 'Non-UTF-8 charsets may cause display issues with special characters',
        }
      );
    }

    return pass(
      'content-mime-type',
      charsetSource === 'meta'
        ? 'Content-Type is correct; UTF-8 is declared by <meta> within the first 1,024 bytes'
        : 'Content-Type header is correctly configured',
      {
        header: contentType,
        mimeType,
        charset,
        charsetSource,
        // The header wins in every browser; a page saved in the other one is garbled
        ...(headerCharset && written && encodingOf(written) !== encoding && { metaCharsetIgnored: written }),
      }
    );
  },
});
