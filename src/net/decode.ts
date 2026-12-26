/**
 * An HTML body as text, in the encoding a browser would read it in.
 *
 * The order is the WHATWG encoding sniffing algorithm's: a byte order mark,
 * the `Content-Type` header, a `<meta>` near the start of the document. With
 * none of them the page is read as UTF-8, where a browser would guess.
 */

export interface PageEncoding {
  /** The encoding the text was read in, by its WHATWG name ("windows-1254") */
  name: string;
  /** What said so; `default` when nothing usable did */
  source: 'bom' | 'header' | 'meta' | 'default';
  /** A declared charset no browser knows, which was passed over */
  unknown?: string;
}

/** How far into the document a declaration is looked for; browsers read past the first 1,024 bytes too */
const META_WINDOW = 8192;

/** The WHATWG name of a charset label, or null for one that names no encoding */
export function encodingOf(label: string): string | null {
  try {
    return new TextDecoder(label.trim()).encoding;
  } catch {
    return null;
  }
}

/** The `charset` parameter of a `Content-Type` value */
export function charsetOf(contentType: string | null | undefined): string | undefined {
  return /;\s*charset\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s;]+))/i.exec(contentType ?? '')?.slice(1).find((value) => value)?.trim();
}

/** The charset a `<meta charset>` or `<meta http-equiv="Content-Type">` declares; comments and scripts do not count */
export function metaCharsetOf(head: string): string | undefined {
  const markup = head.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|title)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '');
  for (const [tag] of markup.matchAll(/<meta\b[^>]*>/gi)) {
    const direct = /\scharset\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>/]+))/i.exec(tag.replace(/\scontent\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, ' '));
    const listed = /http-equiv\s*=\s*["']?\s*content-type/i.test(tag) ? /charset\s*=\s*["']?\s*([^\s;"'>/]+)/i.exec(tag) : null;
    const label = (direct?.slice(1).find((value) => value) ?? listed?.[1])?.trim();
    if (label) return label;
  }
  return undefined;
}

function encodingFor(bytes: Uint8Array, contentType: string | null | undefined): PageEncoding {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { name: 'utf-8', source: 'bom' };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { name: 'utf-16le', source: 'bom' };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { name: 'utf-16be', source: 'bom' };

  let unknown: string | undefined;
  const header = charsetOf(contentType);
  if (header) {
    const name = encodingOf(header);
    if (name) return { name, source: 'header' };
    unknown = header;
  }
  const meta = metaCharsetOf(Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, META_WINDOW)).toString('latin1'));
  if (meta) {
    const name = encodingOf(meta);
    // A <meta> that could be read as ASCII is not in UTF-16, whatever it says
    if (name) return { name: name.startsWith('utf-16') ? 'utf-8' : name, source: 'meta', ...(unknown && { unknown }) };
    unknown ??= meta;
  }
  return { name: 'utf-8', source: 'default', ...(unknown && { unknown }) };
}

/** Decode a page's bytes; bytes the encoding has no character for become U+FFFD, never an error */
export function decodeHtml(bytes: Uint8Array, contentType: string | null | undefined): { text: string; encoding: PageEncoding } {
  const encoding = encodingFor(bytes, contentType);
  return { text: new TextDecoder(encoding.name).decode(bytes), encoding };
}
