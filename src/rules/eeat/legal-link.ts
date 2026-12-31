import type { AuditContext } from '../../types.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { CONTACT_LINK_TEXT, LEGAL_LINK_TEXT, everyLanguage, joinsName } from '../local-phrases.js';
import { foldAccents } from './fold-accents.js';
import { leadsToOwnSite } from './page-elements.js';

const LEGAL_HUB = [/^legal(?:\s+(?:notices?|policies|information|info|documents?|cent(?:er|re)|hub|(?:and|&)\s+privacy))?$/i, ...everyLanguage(LEGAL_LINK_TEXT)];

const CONTACT = [/^contact(?:\s*us)?$/i, ...everyLanguage(CONTACT_LINK_TEXT)];

/** "Legal notice", alone or on one page with the contact: "Mentions légales et contact". Beside any other word "legal" may be a department */
const namesHub = (text: string): boolean => LEGAL_HUB.some((pattern) => pattern.test(text)) || (joinsName(text, LEGAL_HUB) && joinsName(text, CONTACT));

/** A URL's path without its closing slash, to tell a link to the page itself */
export function pathOf(url: string, base: string): string | null {
  try {
    return new URL(url, base).pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/**
 * The footer's link to one page for all legal texts ("Legal", "Aviso legal").
 * Such a page often holds the policy or the terms, or lists them; this page
 * does not show which. On that page itself there is no such link to follow.
 */
export function legalHubLink(context: AuditContext): { href: string; text: string } | null {
  const { $ } = context;
  const page = finalUrlOf(context);
  for (const el of $('a[href]').toArray()) {
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (!namesHub(foldAccents(text))) continue;
    if ($(el).closest('footer, [role="contentinfo"], [class*="footer" i], [id*="footer" i]').length === 0) continue;
    const href = $(el).attr('href') ?? '';
    if (leadsToOwnSite(context, href) === true && pathOf(href, page) !== pathOf(page, page)) return { href, text };
  }
  return null;
}

/** Sections that explain things: `/docs/Web/Privacy` is an article about privacy, not the site's policy */
export const EXPLAINS =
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
