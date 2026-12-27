/** Sections that explain things: `/docs/Web/Privacy` is an article about privacy, not the site's policy */
const EXPLAINS =
  /\/(?:docs?|documentation|wiki|learn|reference|guides?|tutorials?|blog|articles?|news|questions|glossary)(?:\/|$)/i;

/**
 * Whether an address names the site's own legal page by a word as common as
 * "privacy" or "terms": the word stands alone in a part of the address, or
 * begins or ends it (`/privacy`, `/website-terms`, `?page=terms`,
 * `privacy.example.com`). `Define_terms_with_HTML` and `/midterms` do not
 * name one, and neither does an address in a section of articles, unless the
 * page's footer links it.
 *
 * @param href - The link's address, folded by `foldHref`
 * @param inFooter - Whether the link is in the footer, where the legal pages are linked
 */
export function namesLegalPage(href: string, word: string, inFooter: boolean): boolean {
  if (!inFooter && EXPLAINS.test(href)) return false;
  return href
    .toLowerCase()
    .split(/[/?&=#.]+/)
    .some((part) => part === word || [`${word}-`, `${word}_`].some((start) => part.startsWith(start)) || [`-${word}`, `_${word}`].some((end) => part.endsWith(end)));
}
