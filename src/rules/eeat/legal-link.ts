import type { AuditContext, LegalText } from '../../types.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { pageOutcome } from '../../site/groups.js';
import { landingKey } from '../../site/redirect-aliases.js';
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

/** The page that may hold a legal text, and whether the crawl read it and found it `empty` of that text */
export interface LegalHub {
  href: string;
  text: string;
  empty: boolean;
}

/**
 * The footer's link to one page for all legal texts ("Legal", "Aviso legal").
 * Such a page often holds the policy or the terms, or lists them; this page
 * does not show which, and the crawl's record of that one does. Of several
 * such pages, one that may hold the text comes before one that does not. On
 * that page itself there is no such link to follow.
 */
export function legalHubLink(context: AuditContext, wanted: LegalText): LegalHub | null {
  const { $ } = context;
  const page = finalUrlOf(context);
  let empty: LegalHub | null = null;
  for (const el of $('a[href]').toArray()) {
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (!namesHub(foldAccents(text))) continue;
    if ($(el).closest('footer, [role="contentinfo"], [class*="footer" i], [id*="footer" i]').length === 0) continue;
    const href = $(el).attr('href') ?? '';
    if (leadsToOwnSite(context, href) !== true || pathOf(href, page) === pathOf(page, page)) continue;
    if (!lacksText(context, href, wanted)) return { href, text, empty: false };
    empty ??= { href, text, empty: true };
  }
  return empty;
}

/** Whether the crawl read the page behind a link, and the text is not there */
function lacksText(context: AuditContext, href: string, wanted: LegalText): boolean {
  const { site } = context;
  const info = site?.pages?.get(landingKey(site, new URL(href, baseUrlOf(context)).href));
  return info !== undefined && pageOutcome(info) === 'ok' && info.lacksLegalTexts?.includes(wanted) === true;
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
