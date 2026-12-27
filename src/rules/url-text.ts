/**
 * An address as its owner wrote it and a browser shows it, for the rules that
 * judge its text.
 *
 * `new URL()` writes every letter outside ASCII as UTF-8 bytes in percent
 * escapes: `/türkçe` becomes `/t%C3%BCrk%C3%A7e`. Read as text, that has
 * uppercase letters (C, B, A), special characters (%) and 9 characters too
 * many, none of which are in the address.
 */
import { domainToUnicode } from 'node:url';

const ESCAPE = /%[0-9a-f]{2}/gi;
const UTF8 = new TextDecoder('utf-8', { fatal: true });

/** Invisible characters, and spaces: shown decoded they would hide in a message, or break its line. The two joiners are spelling in Persian and Hindi. */
const HIDDEN = /[\p{C}\p{Z}]/u;
const JOINERS = new Set(['\u200c', '\u200d']);

/** How many bytes the UTF-8 character that starts with `lead` has */
function characterBytes(lead: number): number {
  if (lead < 0x80) return 1;
  return lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : 2;
}

/** One run of escapes, `%C3%BC%2F`: decoded where that keeps the address the same */
function decodeRun(run: string): string {
  const bytes = Uint8Array.from(run.slice(1).split('%'), (hex) => Number.parseInt(hex, 16));
  let text = '';
  for (let at = 0; at < bytes.length; ) {
    const size = characterBytes(bytes[at]!);
    let character: string | undefined;
    try {
      character = at + size <= bytes.length ? UTF8.decode(bytes.subarray(at, at + size)) : undefined;
    } catch {
      // Not UTF-8: a byte of another encoding, or a character cut short
    }
    const readable =
      character !== undefined && (size === 1 ? /[\w.~-]/.test(character) : JOINERS.has(character) || !HIDDEN.test(character));
    const taken = readable ? size : character === undefined ? 1 : size;
    text += readable ? character : run.slice(at * 3, (at + taken) * 3).toUpperCase();
    at += taken;
  }
  return text;
}

/**
 * A URL, or a part of one, with its letters decoded.
 *
 * An escape stays (its hex digits in upper case, the normal form) where decoding it would give another address or
 * no readable text: `%2F` and the other reserved characters, `%25`, `%20`,
 * control characters, and bytes that are not UTF-8. Decoded once: `%2541` is
 * the text "%41", not "A". A malformed `%` is left alone. Never throws.
 */
export function addressText(url: string): string {
  return url.replace(/(?:%[0-9a-f]{2})+/gi, decodeRun).normalize('NFC');
}

/**
 * A URL with the hex digits of its escapes in upper case, to compare it with
 * another: `%c3` and `%C3` are the same byte (RFC 3986, section 2.1), and
 * WordPress writes the first where a browser writes the second.
 */
export function withUpperCaseEscapes(url: string): string {
  return url.replace(ESCAPE, (hex) => hex.toUpperCase());
}

/** The path of a URL, decoded by {@link addressText} */
export function pathText(url: URL): string {
  return addressText(url.pathname);
}

/** A whole URL as an address bar shows it: letters decoded, a punycode host in its own script */
export function fullAddressText(url: string): string {
  let written = url;
  try {
    const { hostname } = new URL(url);
    if (hostname.includes('xn--')) written = url.replace(hostname, () => domainToUnicode(hostname) || hostname);
  } catch {
    // Not a URL: read as text
  }
  return addressText(written);
}

/** The uppercase letters of a decoded address, of any script; the hex digits of an escape are no letters of it */
export function uppercaseLetters(text: string): string[] {
  return text.replace(ESCAPE, ' ').match(/[\p{Lu}\p{Lt}]/gu) ?? [];
}

/** A decoded address in lower case. İ becomes a plain i: JavaScript makes it an i and a combining dot. */
export function lowerCaseAddress(text: string): string {
  return text.replace(/%[0-9a-f]{2}|[^%]+|%/gi, (part) => (/^%./.test(part) ? part : part.replace(/İ/g, 'i').toLowerCase()));
}
