/**
 * Whether an answer is an HTML page or a file: JSON, a feed, plain text, an
 * image. The header is not enough. A page sent as `text/plain` or `application/json` is
 * still a page, and its wrong header is a finding (`technical-bad-content-type`),
 * so an answer that does not say HTML is judged by how its body starts. JSON
 * sent as `text/html` is still a file.
 */

const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml']);

/** What may stand before the first tag of a document: byte order mark, space, comments, XML declarations */
const PREAMBLE = /^(?:[\uFEFF\s]+|<!--[\s\S]*?-->|<\?[\s\S]*?\?>)+/;

/** How a whole HTML document starts. `<!DOCTYPE rss` and `<!DOCTYPE svg` do not */
const DOCUMENT_START = /^<(?:!doctype\s+html|html|head|body)(?=[\s>/])/i;

/** How a page without a doctype or `<html>` starts: a tag no XML feed or text file opens with */
const FRAGMENT_START =
  /^<(?:title|meta|link|base|script|style|noscript|div|main|nav|header|footer|section|article|aside|h[1-6]|p|a|span|ul|ol|table|form|img|center|font|br|hr)(?=[\s>/])/i;

/** The root of an XML file, or the start of JSON */
const DATA_START = /^(?:[[{]|<(?:rss|feed|rdf:RDF|urlset|sitemapindex|svg|opml)(?=[\s>/]))/;

/** Characters of the body read; a comment longer than this before the first tag is not a page's */
const START_LENGTH = 65_536;

/** Whether the whole body is one JSON object or list, not a template or a text that opens with a brace */
function isJson(body: string): boolean {
  if (!/^[\uFEFF\s]*[[{]/.test(body)) return false;
  try {
    JSON.parse(body.replace(/^\uFEFF/, ''));
    return true;
  } catch {
    return false;
  }
}

/** The type of a `Content-Type` header without its parameters, in lower case; '' when there is none */
export function mediaTypeOf(contentType: string | null | undefined): string {
  return (contentType ?? '').split(';')[0]!.trim().toLowerCase();
}

/**
 * Whether the answer is a page to audit.
 *
 * Sent as HTML, it is one, unless its whole body is JSON: an empty page is a
 * finding, and a piece of HTML is a page. Sent as plain text, as unknown bytes or with no type, it is one
 * when it starts like a document or like a piece of one. Sent as anything
 * else (JSON, XML, a script, an image), only a whole document counts, since
 * `<p>` or `<a>` can open an XML file too.
 */
export function isHtmlAnswer(contentType: string | null | undefined, body: string): boolean {
  const type = mediaTypeOf(contentType);
  if (HTML_TYPES.has(type)) return !isJson(body);
  const start = body.slice(0, START_LENGTH).replace(PREAMBLE, '');
  // Nothing says what an empty answer without a type is: it is judged, as an empty page
  if (start === '' && type === '') return true;
  if (DOCUMENT_START.test(start)) return true;
  if (type === '') return FRAGMENT_START.test(start) || (!DATA_START.test(start) && /<\s*(!doctype\s+html|html|head|body)\b/i.test(start));
  return (type === 'text/plain' || type === 'application/octet-stream') && FRAGMENT_START.test(start);
}

/**
 * The size of a file as sent, in bytes: what the server stated, else what was
 * read. Null when neither is known: a compressed answer states its compressed
 * size, and a body that is not text has lost bytes in decoding.
 */
export function fileSize(headers: Record<string, string>, body: string): number | null {
  const stated = headers['content-length'];
  if (stated !== undefined && /^\d+$/.test(stated) && !headers['content-encoding']) return Number(stated);
  return body.includes('\uFFFD') ? null : Buffer.byteLength(body, 'utf8');
}
