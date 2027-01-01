/**
 * What a rule's message names of the page it is about: an address, an id, a
 * selector, a title, the text of a link.
 *
 * Forty pages with one problem are one finding, and a report compares messages
 * to know it. A message that ends with the page's own ids made each page a
 * finding of its own: one crawl's report had 852 entries, 236 of them a single
 * cache setting.
 *
 * The names are taken out of the key a report groups by, never out of a
 * message: rules, stored audits and Compare keep every word. An audit stored by
 * an earlier version is therefore grouped the same way.
 */

/**
 * An address. It ends before the punctuation of the sentence around it: a
 * closing bracket is its own only in a pair, or when the address goes on after
 * it, so "(https://example.com/a)" keeps the sentence's.
 */
const ADDRESS = /\bhttps?:\/\/(?:[^\s"'<>“”()]|\([^\s()]*\)|\)(?=[\w%&=/-]))+(?<![,.;:])/g;

/** Several addresses in a row, however many a page has: one name, like a single one */
const ADDRESS_LIST = /…(?:, …)+(?:,? and \d+ more)?/g;

/**
 * Where a rule names something of the page that is not an address, or that
 * comes with a note of its own ("(max-age=3600s)").
 *
 * Only what differs because the pages do. The words that say which problem it
 * is stay: which fields a schema misses, which landmark is absent, which axe
 * rule failed, which parameter a URL carries.
 */
const NAMES: Readonly<Record<string, RegExp>> = {
  'a11y-color-contrast': /(?<=; colours: ).+$/,
  'a11y-duplicate-id': /(?<= references: | found: | read is right: ).+$/,
  'a11y-form-multiple-labels': /(?<= labels: ).+$/,
  'a11y-identical-links-purpose': /(?<= destinations: ).+$/,
  'a11y-touch-targets': /(?<=, such as ).+$/,
  'content-keyword-stuffing': /(?<= density: ").+(?=" appears )/,
  'content-placeholder-text': /(?<= template syntax: | author notes: ).+$/,
  'content-unrendered-markup': /(?<= Markdown: ).+$/,
  'core-canonical-to-homepage': /(?<= page path is ").+(?="$)/,
  'crawl-canonical-form-drift': /(?<= of this page names )\S+(?=, which )/,
  'crawl-hreflang-reciprocity': /(?<=; for )\S+(?= the set names )|(?<= is also the )\S+(?= version of )/,
  'core-title-length': /(?<= words? \(").+(?="\): )/,
  'cwv-cls': /(?<=the largest shift moved ).+$/,
  'cwv-lcp': /(?<=; LCP element: ).+$/,
  // How long a file is kept varies with the page's files; the note about hashed
  // names is a second thing to do
  'perf-asset-cache-policy': /(?<= days: | sets its header: ).+?(?=; \d+ of them (?:has|have) a content hash|; \d+ sent with no-cache|$)/,
  'perf-asset-compression': /(?<= without compression: ).+$/,
  'perf-dom-size': /(?<=Max children: \d+ in ).+?(?= \(recommended: |$)|(?<=Max depth: \d+ at )[^;]+/g,
  'perf-image-encoding': /(?<= over 100KB: | exceeds? 100KB: |WebP or AVIF: ).+?(?=; \d+ images? also |$)/g,
  'perf-lazy-above-fold': /(?<=the LCP element, ).+(?=, does not\))|(?<=^The LCP element \().+(?=\) (?:has|loads) )|(?<=^The image )\S+/,
  'perf-lcp-hints': /(?<=^The LCP image \S+ \().+(?=\) (?:is|has) )|(?<=^The page preloads )\S+/,
  'perf-lcp-subparts': /(?<= \(LCP element: ).+(?=\)$)/,
  'eeat-author-expertise': /(?<=^The page names ).+(?= as its author )/,
  'eeat-terms-of-service': /(?<=; the page shows ).+(?=, so visitors )/,
  'mobile-horizontal-scroll': /(?<= past the edge at ).+$/,
  'mobile-font-size': /(?<=, such as ).+$/,
  'schema-entity-split': /(?<= than one @id: ).+$/,
  'security-cookie-flags': /(?<= HttpOnly: | by browsers: | attribute: |\(longest: ).+$/,
  'social-og-image': /(?<= absolute URL: ").+(?="$)/,
  'social-og-url': /(?<= absolute URL: ").+(?="$)/,
  'technical-trailing-slash': /(?<= trailing slash: ).+$/,
  'url-internal-search': /(?<=param: [^=()]+=).+(?=\)$)|(?<= results page: ).+$|(?<=\(path: ).+(?=, param: )/,
  'url-non-ascii': /(?<= non-ASCII characters?: ).+$/,
  'url-stop-words': /(?<= stop words \().+(?=\): )/,
  'url-uppercase': /(?<= uppercase characters?: ).+$/,
  // The report line is cut at a fixed length, so where it ends depends on how
  // long the address before it was
  'js-console-errors': /(?<= violates the ).+$/,
};

/** What a check could not look at on a page: how it was measured, not what is wrong */
const NOT_LOOKED_AT: Readonly<Record<string, RegExp>> = {
  'images-broken': /; (?:for )?\d+ .+$/,
  'images-size': /(?<=\)); (?:for )?\d+ .+$/,
  'links-external-valid': / \(\d+ (?:could not be verified|not checked).*\)$/,
  'perf-asset-cache-policy': /; \d+ sent with no-cache.+$/,
};

/** The link of the page that comes closest to one a rule did not find, where there is any: `eeat/missing-link.ts` */
const CLOSEST_LINK = /; the closest is ".+" \(.+?\)(?=\. |; the page shows |$)/;

/** Which element axe met first, after the axe rule that failed on it */
const AXE_ELEMENT = /(?<=\(\d+ elements?, first ).+?(?=\)(?:;|$))/g;

/** A message without the names that vary between pages: a key to compare, never text to show */
export function withoutNames(ruleId: string, message: string): string {
  const names = ruleId.startsWith('a11y-axe-') ? AXE_ELEMENT : NAMES[ruleId];
  const aside = NOT_LOOKED_AT[ruleId];
  const said = (aside ? message.replace(aside, '') : message).replace(CLOSEST_LINK, '');
  return (names ? said.replace(names, '…') : said).replace(ADDRESS, '…').replace(ADDRESS_LIST, '…');
}

/** A colour as a stylesheet writes it: its digits are its name, not a quantity */
const COLOUR = /#[\da-f]{6}\b/gi;

/** The addresses and the colours in a message, as written */
export function addressesIn(message: string): string[] {
  return [...(message.match(ADDRESS) ?? []), ...(message.match(COLOUR) ?? [])];
}
