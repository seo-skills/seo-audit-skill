/**
 * An address as a reader writes it: `/çanta` for `/%C3%A7anta`. Only for what
 * is shown and searched; the address itself is never changed. Pure and free of
 * Node, so the UI and the stored searches share it.
 */

/** Bidi and other controls, spaces that are not the plain one, and letters that draw nothing: always as their escape */
export const UNSEEN = /(?! )[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]/u;
export const escaped = (char: string): string => {
  try {
    return encodeURIComponent(char);
  } catch {
    return '%EF%BF%BD'; // Half of a surrogate pair
  }
};

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const lengthOf = (byte: number): number => (byte < 0x80 ? 1 : byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc2 ? 2 : 0);

/** One run of `%XX`; what cannot be seen is escaped again after it. Letters are decoded one by one, so a broken byte costs only itself */
function decodeRun(run: string): string {
  const bytes = Uint8Array.from(run.slice(1).split('%'), (hex) => Number.parseInt(hex, 16));
  let out = '';
  for (let at = 0; at < bytes.length; ) {
    const size = lengthOf(bytes[at]!);
    let char: string | null = null;
    if (size > 1 && at + size <= bytes.length) {
      try {
        char = utf8.decode(bytes.subarray(at, at + size));
      } catch {
        // Not UTF-8: as it is written
      }
    } else if (size === 1 && /[\w.~-]/.test(String.fromCharCode(bytes[at]!))) {
      char = String.fromCharCode(bytes[at]!);
    }
    // What has a meaning in an address (%2F, %3F, %25, %20) stays as it is
    const took = char === null ? 1 : size;
    out += char ?? run.slice(at * 3, (at + took) * 3);
    at += took;
  }
  return out;
}

/** `/%C3%A7anta` as `/çanta`; whatever cannot be decoded, or cannot be seen, stays an escape */
export const readableUrl = (url: string): string =>
  url.replace(/(?:%[0-9a-f]{2})+/gi, decodeRun).replace(new RegExp(UNSEEN.source, 'gu'), escaped);
