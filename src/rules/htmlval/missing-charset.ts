import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { scanSource } from './source-scanner.js';

/**
 * Rule: Check that a character encoding is declared in the HTML document
 *
 * A missing charset declaration can cause character rendering issues and
 * potential security vulnerabilities (charset sniffing attacks).
 *
 * The standard wants the element "serialized completely within the first 1024
 * bytes of the document" (WHATWG HTML, "Specifying the document's character
 * encoding"): browsers look no further before they start to decode. One that
 * ends later still passes when the Content-Type header or a byte order mark
 * names the encoding, since browsers read those first; else it warns.
 *
 * Those bytes are searched before anything is parsed, so a declaration there
 * works outside <head> too: a box printed above the doctype moves the whole
 * head into the body, which htmlval-missing-doctype reports.
 */
const PRESCAN_BYTES = 1024;

export const missingCharsetRule = defineRule({
  id: 'htmlval-missing-charset',
  name: 'Charset Declaration',
  description: 'Checks for a <meta charset> or Content-Type meta tag in the document head',
  category: 'htmlval',
  weight: 15,
  run: async (context: AuditContext) => {
    const { $, headers } = context;

    // Check for <meta charset="...">
    const metaCharset = $('head meta[charset]');
    if (metaCharset.length > 0) {
      const late = lateDeclaration(context);
      if (late) return late;
      return pass(
        'htmlval-missing-charset',
        'Charset is declared via <meta charset>',
        { method: 'meta-charset', value: metaCharset.attr('charset') }
      );
    }

    // Check for <meta http-equiv="Content-Type" content="...charset=...">
    const httpEquiv = $('head meta[http-equiv="Content-Type" i]').filter((_, el) => /charset\s*=/i.test($(el).attr('content') ?? ''));
    if (httpEquiv.length > 0) {
      const late = lateDeclaration(context);
      if (late) return late;
      return pass(
        'htmlval-missing-charset',
        'Charset is declared via <meta http-equiv="Content-Type">',
        { method: 'http-equiv', value: httpEquiv.attr('content') }
      );
    }

    const outside = declaredOutsideHead(context);
    if (outside && outside.endByte <= PRESCAN_BYTES) {
      return pass(
        'htmlval-missing-charset',
        `Charset is declared via <meta>, outside <head> but in the first ${PRESCAN_BYTES.toLocaleString('en-US')} bytes, where browsers look for it`,
        { method: outside.method, value: outside.value, inHead: false, endByte: outside.endByte }
      );
    }
    const misplaced = outside && { inHead: false, endByte: outside.endByte };
    const tooLate = outside && `The charset <meta> is not in <head> and ends at byte ${outside.endByte.toLocaleString('en-US')}, after the first ${PRESCAN_BYTES.toLocaleString('en-US')} where browsers look for it`;

    // Check Content-Type header as fallback
    const contentType = headers['content-type'] || '';
    if (/charset=/i.test(contentType)) {
      return warn(
        'htmlval-missing-charset',
        tooLate
          ? `${tooLate}; only the HTTP Content-Type header declares it in time. Move <meta charset="utf-8"> to the very top of <head>`
          : 'Charset is only declared in the HTTP Content-Type header, not in HTML. Add <meta charset="utf-8"> to <head>',
        { method: 'header-only', headerValue: contentType, ...misplaced }
      );
    }

    // A byte order mark settles it for every browser, before header and <meta>
    if (context.encoding?.source === 'bom') {
      return warn(
        'htmlval-missing-charset',
        tooLate
          ? `${tooLate}; only the file's byte order mark (${context.encoding.name}) declares it in time. Save the page as UTF-8 and move <meta charset="utf-8"> to the very top of <head>`
          : `Charset is only declared by the file's byte order mark (${context.encoding.name}). Save the page as UTF-8 and add <meta charset="utf-8"> to <head>`,
        { method: 'bom', value: context.encoding.name, ...misplaced }
      );
    }

    return fail(
      'htmlval-missing-charset',
      tooLate ? `${tooLate}. Move <meta charset="utf-8"> to the very top of <head>` : 'No charset declaration found. Put <meta charset="utf-8"> at the very top of <head>',
      { found: false, ...misplaced }
    );
  },
});

/** The first <meta> of the source that names an encoding, for a page whose <head> holds none; not one in a comment, a script or a template */
function declaredOutsideHead({ $, html }: AuditContext): { method: string; value: string; endByte: number } | null {
  for (const { name, closing, start, end } of scanSource(html).tags) {
    if (name !== 'meta' || closing) continue;
    const tag = $(html.slice(start, end));
    const named = tag.attr('charset')?.trim();
    const content = /^content-type$/i.test(tag.attr('http-equiv')?.trim() ?? '') ? tag.attr('content') : undefined;
    const value = named || (/charset\s*=\s*[^\s;]/i.test(content ?? '') ? content : undefined);
    if (value) return { method: named ? 'meta-charset' : 'http-equiv', value, endByte: Buffer.byteLength(html.slice(0, end), 'utf8') };
  }
  return null;
}

/** What to say when the declaration ends past the bytes a browser searches, or null when it does not */
function lateDeclaration(context: AuditContext): RuleResult | null {
  const { html, headers } = context;
  const tag = scanSource(html).tags.find(({ name, closing, start, end }) => name === 'meta' && !closing && /charset\s*=/i.test(html.slice(start, end)));
  if (!tag) return null;
  const endByte = Buffer.byteLength(html.slice(0, tag.end), 'utf8');
  if (endByte <= PRESCAN_BYTES) return null;
  const where = `ends at byte ${endByte.toLocaleString('en-US')}, after the first ${PRESCAN_BYTES.toLocaleString('en-US')} where the HTML standard wants it`;
  const details = { method: 'meta-late', endByte, limit: PRESCAN_BYTES, recommendation: 'Move <meta charset="utf-8"> to the very top of <head>, above inline scripts and comments' };
  const otherwise = /charset=/i.test(headers['content-type'] || '') ? 'the Content-Type header' : context.encoding?.source === 'bom' ? 'a byte order mark' : null;
  return otherwise
    ? pass('htmlval-missing-charset', `The charset <meta> ${where}; browsers read the encoding from ${otherwise} here`, details)
    : warn('htmlval-missing-charset', `The charset <meta> ${where}, and no Content-Type header names the encoding, so a browser may start with a wrong guess`, details);
}
