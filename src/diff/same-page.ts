/**
 * Whether two versions of a page's HTML are one page, so surely that a rule
 * which answers differently on them was not answering to an edit.
 *
 * Far stricter than what `seomator diff --html` leaves out as noise. The diff
 * saves a reader from hashes and ids; here a value taken for noise hides an
 * edit, and "the page did not change" is then false: a key put in a script, an
 * order number in the title, an `integrity` that was repaired. So the two are the
 * same byte for byte, but for the values that a request makes and no rule reads:
 * a `nonce` attribute, and a form token whose field or `<meta>` is named as one.
 *
 * Such a value must be as long as the one it replaced, since rules read sizes.
 *
 * An address that a proxy hides from bots is written with another key on every
 * request. The key is its first byte, so it is read, and the addresses compared.
 */
import { htmlLines } from './lines.js';

/** Names only a form's request token has: `csrf-token`, `authenticity_token`, `__RequestVerificationToken`, `_token` */
const TOKEN_NAME = /csrf|xsrf|^authenticity_token$|^__requestverificationtoken$|^__viewstate$|^__eventvalidation$|^_token$|^_wpnonce$/i;
const NAMED = /\s(?:name|id)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
const NONCE = /(\snonce\s*=\s*)("[^"]*"|'[^']*'|[^\s"'>]+)/gi;
const VALUE = /(\s(?:value|content)\s*=\s*)("[^"]*"|'[^']*'|[^\s"'>]+)/gi;

const blank = (_: string, before: string, value: string): string => before + '*'.repeat(value.length);

/** `data-cfemail="…"` and `/cdn-cgi/l/email-protection#…`: a key, then every byte of the address XOR that key */
const HIDDEN_ADDRESS = /(\sdata-cfemail=["']?|\/cdn-cgi\/l\/email-protection#)((?:[0-9a-f]{2}){2,})(?![0-9a-f])/gi;

const withKeyZero = (_: string, before: string, value: string): string => {
  const [key, ...rest] = Buffer.from(value, 'hex');
  return `${before}00${Buffer.from(rest.map((byte) => byte ^ key!)).toString('hex')}`;
};

/** A tag with the values of the request blanked out, as long as it was */
function withoutTokens(tag: string): string {
  const readable = /email/i.test(tag) ? tag.replace(HIDDEN_ADDRESS, withKeyZero) : tag;
  const plain = /\snonce/i.test(readable) ? readable.replace(NONCE, blank) : readable;
  if (!/^<meta\s/i.test(tag) && !(/^<input\s/i.test(tag) && /\stype\s*=\s*["']?hidden\b/i.test(tag))) return plain;
  const named = [...tag.matchAll(NAMED)].some(([, double, single, bare]) => TOKEN_NAME.test(double ?? single ?? bare ?? ''));
  return named ? plain.replace(VALUE, blank) : plain;
}

export function samePage(before: string, after: string): boolean {
  if (before === after) return true;
  if (before.length !== after.length) return false;
  return settled(before) === settled(after);
}

/** The HTML with those values blanked out in its tags; scripts, text and comments as they are */
const settled = (html: string): string =>
  htmlLines(html)
    .flatMap((line) => line.pieces)
    .map(({ text, type }) => (type === 'tag' ? withoutTokens(text) : text))
    .join('');
