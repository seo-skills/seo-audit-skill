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
 *
 * All of these are attributes of a real tag, so the tags are read as a browser
 * reads them. A description that says `nonce=abc`, a script that writes a tag and
 * a comment are the page's own words. HTML that cannot be read for certain is
 * compared as it is from there on: it counts as changed.
 */

/** Names only a form's request token has: `csrf-token`, `authenticity_token`, `__RequestVerificationToken`, `_token` */
const TOKEN_NAME = /csrf|xsrf|^authenticity_token$|^__requestverificationtoken$|^__viewstate$|^__eventvalidation$|^_token$|^_wpnonce$/i;
/** The address of a link that hides an email address, before the bytes */
const HIDING_LINK = /^(?:(?:https?:)?\/\/[^/?#]+)?\/cdn-cgi\/l\/email-protection#(?=(?:[0-9a-f]{2}){2,}$)/i;
const HIDDEN = /^(?:[0-9a-f]{2}){2,}$/i;

/** Elements whose content holds no tags */
const TEXT_ONLY = new Set(['script', 'style', 'title', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes']);

const TAG_NAME = /[a-z][^\t\n\f\r />]*/iy;
/** One attribute: its name, and its value in double quotes, in single ones or in none */
const ATTRIBUTE = /[\t\n\f\r /]*([^\t\n\f\r />="'<]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r >"'<=`]+)(?=[\t\n\f\r >])))?/dy;
const TAG_END = /[\t\n\f\r /]*>/y;

interface Value {
  text: string;
  /** Where it stands in the HTML, without its quotes */
  from: number;
}

/** A hidden address written with the key 0; `bytes` is a key, then every byte of the address XOR that key */
const withKeyZero = (bytes: string): string => {
  const [key, ...rest] = Buffer.from(bytes, 'hex');
  return `00${Buffer.from(rest.map((byte) => byte ^ key!)).toString('hex')}`;
};

/** The values of a tag that a request makes, and what to compare in place of each, as long as it was */
function requestValues(tag: string, attributes: ReadonlyMap<string, Value>): Array<Value & { plain: string }> {
  const found: Array<Value & { plain: string }> = [];
  const take = (value: Value | undefined, plain: (text: string) => string) => void (value && found.push({ ...value, plain: plain(value.text) }));
  const stars = (text: string) => '*'.repeat(text.length);
  const text = (name: string) => attributes.get(name)?.text;

  take(attributes.get('nonce'), stars);
  if (TOKEN_NAME.test(text('name') ?? text('id') ?? '')) {
    if (tag === 'input' && text('type')?.toLowerCase() === 'hidden') take(attributes.get('value'), stars);
    // With a `property` or `http-equiv` beside its name, it is read as something else too
    if (tag === 'meta' && !['property', 'http-equiv', 'itemprop'].some((name) => attributes.has(name))) take(attributes.get('content'), stars);
  }
  if (HIDDEN.test(text('data-cfemail') ?? '')) take(attributes.get('data-cfemail'), withKeyZero);
  const link = tag === 'a' ? HIDING_LINK.exec(text('href') ?? '')?.[0] : undefined;
  if (link !== undefined) take(attributes.get('href'), (href) => link + withKeyZero(href.slice(link.length)));
  return found;
}

export function samePage(before: string, after: string): boolean {
  if (before === after) return true;
  if (before.length !== after.length) return false;
  return settled(before) === settled(after);
}

/** The HTML with those values replaced; what cannot be read for certain, and all after it, as it is */
function settled(html: string): string {
  let out = '';
  /** Up to where `out` has the HTML */
  let copied = 0;
  const match = (pattern: RegExp, from: number) => {
    pattern.lastIndex = from;
    return pattern.exec(html);
  };

  for (let at = html.indexOf('<'); at !== -1; at = html.indexOf('<', at)) {
    if (html.startsWith('<!--', at)) {
      const end = html.indexOf('-->', at + 4);
      // Browsers end these two early, and what follows is no comment to them
      if (end === -1 || /^<!--(?:-?>)|--!>/.test(html.slice(at, end + 3))) break;
      at = end + 3;
      continue;
    }
    // Text in an <svg>, and a tag that never closes in HTML
    if (html.startsWith('<![CDATA[', at)) break;
    const closing = html[at + 1] === '/';
    const name = match(TAG_NAME, at + (closing ? 2 : 1))?.[0].toLowerCase();
    if (name === undefined) {
      if (!/[!?/]/.test(html[at + 1] ?? '')) at++;
      else {
        const end = html.indexOf('>', at);
        if (end === -1) break;
        at = end + 1;
      }
      continue;
    }

    at = TAG_NAME.lastIndex;
    const attributes = new Map<string, Value>();
    for (let found = match(ATTRIBUTE, at); found; found = match(ATTRIBUTE, at)) {
      at = ATTRIBUTE.lastIndex;
      const group = [2, 3, 4].find((i) => found![i] !== undefined);
      const key = found[1]!.toLowerCase();
      // Of two with one name, a browser takes the first
      if (!attributes.has(key)) attributes.set(key, group === undefined ? { text: '', from: at } : { text: found[group]!, from: found.indices![group]![0] });
    }
    if (!match(TAG_END, at)) break;
    at = TAG_END.lastIndex;
    if (closing) continue;
    for (const { text, from, plain } of requestValues(name, attributes).sort((a, b) => a.from - b.from)) {
      out += html.slice(copied, from) + plain;
      copied = from + text.length;
    }

    if (name === 'plaintext') break;
    if (!TEXT_ONLY.has(name)) continue;
    const close = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, 'gi');
    close.lastIndex = at;
    const end = close.exec(html)?.index;
    // A script that opens a comment and a script in it does not end at the first end tag
    if (end === undefined || (name === 'script' && /<!--[\s\S]*<script/i.test(html.slice(at, end)))) break;
    at = end;
  }
  return out + html.slice(copied);
}
