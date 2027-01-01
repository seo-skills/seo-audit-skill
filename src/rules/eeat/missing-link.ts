/**
 * What a rule says when no link of a page has a name it knows.
 *
 * A list of names is never complete, so "not found" is not "not there": the
 * sentence says what was looked for, and shows the page of that kind other
 * pages of the crawl link, or the closest link of this page.
 */
import type { CheerioAPI } from 'cheerio';
import type { AuditContext, SiteContext } from '../../types.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { addressOf, oncePerCrawl, pageOutcome } from '../../site/groups.js';
import { landingKey } from '../../site/redirect-aliases.js';
import { linkName } from '../a11y/visible-text.js';
import { isDocumentationUrl, isEntryOfSection, isHomepageUrl, isListingUrl } from '../content/page-kind.js';
import { foldAccents, foldHref } from './fold-accents.js';
import { leadsToAnotherSite } from './page-elements.js';

/** A page a rule looks for a link to */
export interface SoughtPage {
  /** What it is called in a message: "contact page" */
  what: string;
  /** Whether a link of the site with this text and address leads there */
  named: (text: string, href: string) => boolean;
  /** The roots of its names in every language, as whole words without accents. Read in a link's text, and in the last part of its address */
  near: RegExp;
  /** Another page or a subject that has such a root in its name: a faculty of communication. Read without accents */
  not?: (text: string, href: string) => boolean;
  /** The page of that kind the crawl knows; made by {@link soughtPage} */
  known: (site: SiteContext) => string | null;
}

/** A longer text is a teaser or a sentence, not the name of a page */
const MAX_NAME = 80;
const MAX_NAME_WORDS = 6;

/** Of an address in a message */
const MAX_ADDRESS = 200;

/** A page one other page links is that page's subject, and no page the site has for all of them */
const MIN_LINKING_PAGES = 2;

/** A language or a country at the start of an address: `/en/`, `/pt-br/` */
const LOCALE = /^[a-z]{2}(?:[-_][a-z]{2,4})?$/i;

/**
 * The section an address is in, `jobs` of `/en/jobs/contact-us`; null for one at the top.
 * A page in a section is the site's only if other sections link it, by its name:
 * a department has a contact page and an about page of its own.
 */
function sectionOf(href: string): string | null {
  if (!URL.canParse(href)) return null;
  const { host, pathname } = new URL(href);
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length > 1 && LOCALE.test(parts[0]!)) parts.shift();
  return parts.length > 1 ? `${host}/${parts[0]!.toLowerCase()}` : null;
}

/** Parts of an address whose last part names a subject and not a page of the site: posts by date, goods, documentation */
const NAMES_A_SUBJECT = /\/(?:\d{4}\/\d{1,2}|tags?|etiket\p{L}*|topics?|konu|products?|urun(?:ler)?|shop|magaza|books?|kitap|questions?|search|arama|industries|sectors?|solutions?|cozumler|hizmetler|services)\//iu;

/** The last part of an address in words: `/en/about-the-team.html` is "about the team" */
function lastWords(href: string): string {
  const path = foldHref(href).replace(/^(?:https?:)?\/\/[^/]*/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  return path.slice(path.lastIndexOf('/') + 1).replace(/\.\w{2,5}$/, '').replace(/[-_+]+/g, ' ');
}

const isName = (words: string): boolean => words !== '' && words.length <= MAX_NAME && words.split(/\s+/).length <= MAX_NAME_WORDS;

/** Whether a link may be the one that is sought: its text or the last part of its address has a root of the name, and neither says that it is something else */
export function resembles(page: Pick<SoughtPage, 'near' | 'not'>, text: string, href: string): boolean {
  const name = foldAccents(text);
  const address = lastWords(href);
  // "About us" may lead to the front page, which every page links as a logo or a language too
  if (isHomepageUrl(href) || /^(?:index|default|home)$/.test(address)) return false;
  if (!isName(name) || NAMES_A_SUBJECT.test(foldHref(href)) || isEntryOfSection(href) || isListingUrl(href) || isDocumentationUrl(href)) return false;
  if (page.not?.(name, href) || page.not?.(address, '')) return false;
  return page.near.test(name) || (isName(address) && page.near.test(address));
}

export function soughtPage(page: Omit<SoughtPage, 'known'>): SoughtPage {
  // The page most others link by such a name; of two with as many, the first by address
  const known = oncePerCrawl((site: SiteContext): string | null => {
    let best: { key: string; from: number } | null = null;
    for (const [key, edges] of site.inboundEdgesByUrl ?? []) {
      const section = sectionOf(key);
      const linking = new Set(edges.filter(({ anchor }) => isKnownAs(page, anchor.replace(/\s+/g, ' ').trim(), key, section !== null)).map((edge) => edge.from));
      const outside = section === null ? linking.size : [...linking].filter((from) => sectionOf(from) !== section).length;
      const from = outside < MIN_LINKING_PAGES ? 0 : linking.size;
      if (from === 0 || (best && (from < best.from || (from === best.from && key > best.key)))) continue;
      const info = site.pages?.get(landingKey(site, key));
      if (info && pageOutcome(info) === 'error') continue;
      best = { key, from };
    }
    return best && addressOf(site, best.key);
  });
  return { ...page, known };
}

/** Whether a link calls its page by a name that is sought; `byText` when the address alone is not enough */
const isKnownAs = (page: Omit<SoughtPage, 'known'>, text: string, href: string, byText: boolean): boolean =>
  page.named(text, href) && resembles(page, text, href) && (!byText || page.near.test(foldAccents(text)));

/** The link that comes closest, in the footer before the rest of the page */
function nearestLink($: CheerioAPI, context: AuditContext, sought: SoughtPage): { href: string; text: string } | null {
  let first: { href: string; text: string } | null = null;
  const base = baseUrlOf(context);
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    const text = linkName($, el).replace(/\s+/g, ' ').trim();
    if (/^(?:#|javascript:|mailto:|tel:)/i.test(href) || !URL.canParse(href, base) || leadsToAnotherSite(context, href) || !resembles(sought, text, new URL(href, base).href)) continue;
    const link = { href: href.slice(0, MAX_ADDRESS), text };
    if ($(el).closest('footer, [role="contentinfo"], [class*="footer" i], [id*="footer" i]').length > 0) return link;
    first ??= link;
  }
  return first;
}

/** The text by which the page links an address; null when it does not */
function linkedAs(context: AuditContext, site: SiteContext, address: string): string | null {
  const { $ } = context;
  const base = baseUrlOf(context);
  const sought = landingKey(site, address);
  // `/contact?ref=footer` leads to `/contact`: a query on an address that has none only says where the visitor came from
  const bare = !address.includes('?');
  const el = $('a[href]').toArray().find((link) => {
    const href = $(link).attr('href') ?? '';
    if (!URL.canParse(href, base)) return false;
    const url = new URL(href, base);
    if (bare) url.search = '';
    return landingKey(site, url.href) === sought;
  });
  return el ? linkName($, el).replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) : null;
}

export interface MissingLink {
  /** The sentence, without a full stop */
  message: string;
  /** For the details: the page other pages link, or the closest link of this one */
  details: { linkedElsewhere?: string; nearest?: { href: string; text: string } };
  /** Whether nothing is missing after all: this page is the one the others link, or links it by another name. `message` says which */
  settled: boolean;
}

/** What to say of a page none of whose links has a name known for `sought` */
export function missingLink(context: AuditContext, sought: SoughtPage): MissingLink {
  const { site, $ } = context;
  const nearest = nearestLink($, context, sought);
  const closest = nearest ? `; the closest is "${nearest.text}" (${nearest.href})` : '';
  const elsewhere = site?.inboundEdgesByUrl ? sought.known(site) : null;
  if (site && elsewhere) {
    const isHere = landingKey(site, elsewhere) === landingKey(site, finalUrlOf(context));
    const name = isHere ? null : linkedAs(context, site, elsewhere);
    const settled = isHere
      ? `This is the page other pages of the site link as its ${sought.what}, so it needs no link to itself`
      : name !== null
        ? `This page links ${elsewhere}, which other pages link as the site's ${sought.what}, by another name: "${name}"`
        : null;
    return { message: settled ?? `This page does not link the site's ${sought.what}, which other pages link: ${elsewhere}${closest}`, details: { linkedElsewhere: elsewhere, ...(nearest && { nearest }) }, settled: settled !== null };
  }
  return {
    message: `No link on this page has a name this check knows for ${/^[aeiou]/.test(sought.what) ? 'an' : 'a'} ${sought.what}${closest}`,
    details: nearest ? { nearest } : {},
    settled: false,
  };
}
