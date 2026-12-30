import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, notMeasured } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { CONTACT_LINK_TEXT, everyLanguage } from '../local-phrases.js';
import { foldAccents, foldHref } from './fold-accents.js';
import { pathOf } from './legal-link.js';
import { bodyTextWithout } from '../content/utils/text-extractor.js';
import { leadsToAnotherSite, leadsToOwnSite, namedWith, shopParts } from './page-elements.js';
import { ORG_TYPES } from '../schema/organization.js';
import { LOCAL_TYPES } from '../schema/local-business.js';

/**
 * Address pattern detection
 * Matches common address formats across different countries
 *
 * The patterns run on text whose whitespace is collapsed to single spaces
 * (`searchableText`), so they match a literal space. Each part is bounded and
 * no two neighbouring parts can take the same characters in many ways: with
 * open `[\w\s]+` and `\s*` parts side by side, a long run of words or spaces
 * was split every possible way at every number in the text, and a long footer
 * took minutes. Free-text parts stop at 80 characters, longer than any street
 * or town name. A street word must start a word, so the "st" inside
 * "Pinterest" or "Forest" is not read as a street, and it may end in a period
 * ("St.", "Blvd."). Street words that end in "way" are listed whole
 * (Parkway, Broadway, Highway, Gateway), so "away" and "always" are not
 * streets. A US address may have no name before its street word ("1585
 * Broadway") and one more comma-separated part before the town ("Highway 55,",
 * "Gateway Center,", "Suite 400,"); the comma ends that part, so it cannot
 * overlap the town. "Trail" counts only with a state and ZIP code behind it:
 * "30 day audit trail, ..." is no street.
 */
const ADDRESS_PATTERNS = {
  // US-style: 123 Main St, City, ST 12345
  us: /\d{1,6} [\w ]{0,80}\b(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|boulevard|blvd|way|court|ct|place|pl|parkway|pkwy|broadway|highway|hwy|freeway|fwy|expressway|expy|gateway|trail)\.?[ ,]{1,3}(?:[\w ]{1,80}, ?)?[\w ]{1,80},? ?[A-Z]{2} ?\d{5}(-\d{4})?/i,
  // UK-style: 123 High Street, London, SW1A 1AA (the street and town either
  // run together or are split by one comma, then an optional comma)
  uk: /\d{1,6} (?:[\w ]{2,160}|[\w ]{1,80},[\w ]{1,80}),? ?[A-Z]{1,2}\d{1,2}[A-Z]? ?\d[A-Z]{2}/i,
  // Generic: number + street name + city/region pattern
  generic: /\d{1,6}[- ]?\d{0,6} [\w ]{3,30}\b(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|way|plaza|square|park|parkway|pkwy|broadway|highway|hwy|freeway|fwy|expressway|expy|gateway)\.?[ ,]{1,3}[\w ]+/i,
  // Turkish: İpek Sokak No.5, 34433 Beyoğlu. The street word needs a house number or a postal code behind it
  tr: /(?<!\p{L})(?:cad(?:desi|\.)|cd\.|sok(?:a[kğ][ıi]?|\.)|sk\.|bulvar[ıi]|blv\.|mah(?:allesi|\.)).{0,60}?(?:(?<!\p{L})no ?[:.]? ?\d{1,4}(?!\d)|(?<!\d)\d{5}(?!\d) ?\p{L})/iu,
  // Turkish without a street word: Örnek Yolu 8. Km. 34000 Merkez/Örnek. The postal code stands before "district/province"
  trPlace: /(?<!\d)\d{5} \p{L}[\p{L} ]{1,40} ?\/ ?\p{L}{3}/iu,
  // German and Dutch: Karl-Beispiel-Allee 10, 30625 Hannover; Voorbeeldstraat 200, 1013 CP Amsterdam
  deNl: /(?:stra(?:ß|ss)e|str\.|allee|weg|platz|gasse|damm|ufer|straat|laan|plein|gracht|kade|singel) \d{1,4} ?[a-z]?(?: ?[-–/] ?\d{1,4})?[ ,|·•-]{1,4}(?:[a-z]{1,2}-)?(?:\d{5}|\d{4}(?: ?[a-z]{2})?) \p{L}{2}/iu,
  // PO Box
  poBox: /p\.?o\.? ?box ?\d{1,10}/i,
};

/** More footer text than any real footer holds; a backstop, not a sample */
const MAX_SEARCH_CHARS = 100_000;

/** An address with its postal code or house number, which no other text looks like */
const FULL_ADDRESSES = [ADDRESS_PATTERNS.us, ADDRESS_PATTERNS.uk, ADDRESS_PATTERNS.tr, ADDRESS_PATTERNS.deNl];

/** The address a pattern found, from the word it begins in: the pattern may start at the end of "Voorbeeldstraat" */
function shownAddress(text: string, match: RegExpMatchArray): string {
  const start = match.index ?? 0;
  return text.slice(text.lastIndexOf(' ', start) + 1, start + match[0].length + 20).slice(0, 100).trim();
}

/** Text the address patterns can search: whitespace collapsed, length capped */
function searchableText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_SEARCH_CHARS);
}

/**
 * Schema.org address selectors and patterns
 */
const SCHEMA_ADDRESS_TYPES = [
  'PostalAddress',
  'Place',
  'LocalBusiness',
  'Organization',
];
/** The kinds of business whose name does not say so: a `Corporation`, a `Restaurant` */
const BUSINESS_TYPES = new Set([...ORG_TYPES, ...LOCAL_TYPES]);
const statesAddress = (type: string): boolean =>
  SCHEMA_ADDRESS_TYPES.some((t) => type.includes(t)) || BUSINESS_TYPES.has(type.replace(/^.*[/:]/, ''));

const NAMED_FOOTER = '[class*="footer" i], [id*="footer" i]';
/** The foot of a card, a post or a dialog, not of the page */
const PART_FOOTER = /(?:card|entry|post|article|modal|dialog|comment|table|widget)[-_]*footer/i;

/** The site's footer where only a class or an id says so: `<div id="section-footer" class="site-footer">` */
function namedFooters($: CheerioAPI): Element[] {
  return $(NAMED_FOOTER)
    .toArray()
    .filter((el): el is Element => el.type === 'tag' && el.name !== 'html' && el.name !== 'body')
    .filter((el) => {
      const box = $(el);
      if (PART_FOOTER.test(`${box.attr('class') ?? ''} ${box.attr('id') ?? ''}`)) return false;
      // `<div class="has-sticky-footer">` around the whole page is no footer; some
      // shop themes put the site's footer inside <main>
      return box.closest('article').length === 0 && box.find('main, h1').length === 0;
    });
}

/** Where a node names the business behind the page */
const HOLDS_THE_BUSINESS = ['@graph', 'publisher', 'seller', 'provider', 'mainEntity', 'parentOrganization', 'isPartOf'];

/**
 * Address-related selectors in HTML
 */
const ADDRESS_SELECTORS = [
  'address',
  '[itemtype*="PostalAddress"]',
  '[itemprop="address"]',
  '[class*="address"]',
  '[class*="location"]',
  '.contact-info',
  '.company-info',
  '.footer-address',
];

/**
 * Looks for a street address in the page text or its schema
 *
 * A physical address builds trust by showing the business has
 * a real-world presence. This is especially important for
 * e-commerce, local businesses, and service providers.
 */
export const physicalAddressRule = defineRule({
  id: 'eeat-physical-address',
  name: 'Physical Address',
  description: 'Looks for a street address in the page text or its schema',
  category: 'eeat',
  weight: 6,

  run(context: AuditContext): RuleResult {
    const { $ } = context;
    const foundAddresses: Array<{ source: string; value: string }> = [];

    // 1. Check Schema.org for address
    $('script[type="application/ld+json"]').each((_, el) => {
      try {
        const content = $(el).html();
        if (content) {
          const data = JSON.parse(content);

          const checkAddress = (obj: unknown): void => {
            if (!obj || typeof obj !== 'object') return;
            const record = obj as Record<string, unknown>;

            // Check @type for address-related types
            const types = [record['@type']].flat().filter((type): type is string => typeof type === 'string');
            if (types.some(statesAddress)) {
              // Look for address property
              if (record.address) {
                const addr = [record.address].flat()[0] as Record<string, unknown>;
                const parts = [
                  addr.streetAddress,
                  addr.addressLocality,
                  addr.addressRegion,
                  addr.postalCode,
                  addr.addressCountry,
                ].filter(Boolean);

                // The whole address may stand in the street line, its number and town with it
                const isWhole = typeof addr.streetAddress === 'string' && /\d/.test(addr.streetAddress) && addr.streetAddress.trim().split(/\s+/).length >= 4;
                if (parts.length >= 2 || isWhole) {
                  foundAddresses.push({
                    source: 'Schema.org',
                    value: parts.join(', ').slice(0, 100),
                  });
                }
              }
            }

            // A publisher stands inside its article, a shop in an array or @graph.
            // The place of an event or a job is not the business's address
            for (const key of HOLDS_THE_BUSINESS) for (const item of [record[key]].flat()) checkAddress(item);
          };

          for (const item of [data].flat()) checkAddress(item);
        }
      } catch {
        // Invalid JSON, skip
      }
    });

    // 2. Check HTML address elements and selectors
    for (const selector of ADDRESS_SELECTORS) {
      $(selector).each((_, el) => {
        const text = $(el).text().trim();
        if (text.length > 10 && text.length < 200) {
          // Check if it looks like an address
          const searchable = searchableText(text);
          for (const pattern of Object.values(ADDRESS_PATTERNS)) {
            const match = searchable.match(pattern);
            if (match) {
              foundAddresses.push({
                source: `HTML (${selector})`,
                value: shownAddress(searchable, match),
              });
              return; // Stop checking this element
            }
          }
        }
      });
    }

    // 3. Check footer specifically for addresses
    for (const footer of foundAddresses.length === 0 ? [$('footer, [role="contentinfo"], .footer'), $(namedFooters($))] : []) {
      const footerText = searchableText(footer.text());
      if (foundAddresses.length > 0) break;
      for (const pattern of Object.values(ADDRESS_PATTERNS)) {
        const match = footerText.match(pattern);
        if (match) {
          foundAddresses.push({
            source: 'Footer',
            value: shownAddress(footerText, match),
          });
          break;
        }
      }
    }

    // 4. Check for Google Maps embed
    const hasGoogleMaps = $('iframe[src*="google.com/maps"], iframe[src*="maps.google"]').length > 0;
    if (hasGoogleMaps) {
      foundAddresses.push({
        source: 'Google Maps embed',
        value: 'Map embedded on page',
      });
    }

    // 5. Check for microdata address
    const microdataAddress = $('[itemprop="streetAddress"]').text().trim();
    const microdataCity = $('[itemprop="addressLocality"]').text().trim();
    if (microdataAddress && microdataCity) {
      foundAddresses.push({
        source: 'Microdata',
        value: `${microdataAddress}, ${microdataCity}`.slice(0, 100),
      });
    }

    // Determine if site likely needs an address
    const isBusinessSite = sellsSomething(context);

    const isLocalBusiness = $('script[type="application/ld+json"]').filter((_, el) => {
      const content = $(el).html() || '';
      // The type of a node, not a word in its text: a news article may be about an app store
      return /"@type"\s*:\s*(?:\[[^\]]*)?"[^"]*(?:LocalBusiness|Store|Restaurant|Hotel|MedicalBusiness)"/.test(content);
    }).length > 0;

    // Before saying that a business gives none: an imprint, or a footer without a name, holds it in its
    // text. On another page an address in the text or on a card may be anybody's
    if (foundAddresses.length === 0 && (isLocalBusiness || isBusinessSite)) {
      const path = foldHref(pathOf(finalUrlOf(context), finalUrlOf(context)) ?? '');
      const unread = IMPRINT.path.test(path) || CONTACT.path.test(path) ? '' : ', main, article, [class*="card" i]';
      const text = searchableText(bodyTextWithout($, `script, style, noscript, template${unread}`));
      const match = FULL_ADDRESSES.map((pattern) => text.match(pattern)).find(Boolean);
      if (match) foundAddresses.push({ source: 'Page text', value: shownAddress(text, match) });
    }

    // Deduplicate addresses
    const uniqueAddresses = foundAddresses.filter(
      (addr, index, arr) => arr.findIndex((a) => a.value === addr.value) === index
    );

    if (uniqueAddresses.length > 0) {
      const hasSchemaAddress = uniqueAddresses.some((a) => a.source === 'Schema.org');

      return {
        ruleId: 'eeat-physical-address',
        status: 'pass',
        score: 100,
        message: `Physical address found${hasSchemaAddress ? ' with structured data' : ''}`,
        details: {
          hasAddress: true,
          hasSchemaMarkup: hasSchemaAddress,
          hasGoogleMaps,
          addresses: uniqueAddresses.slice(0, 3),
        },
      };
    }

    // No address found
    if (isLocalBusiness || isBusinessSite) {
      const where = addressPage(context);
      if (where) {
        return notMeasured(
          'eeat-physical-address',
          `No address on this page; it links "${where.text}", the page where a site gives its address and where this is judged`,
          { hasAddress: false, isBusinessSite: true, addressPage: where.href },
          'could-not-verify'
        );
      }
      return {
        ruleId: 'eeat-physical-address',
        status: 'warn',
        score: 50,
        message: 'No physical address found - important for business trust signals',
        details: {
          hasAddress: false,
          isBusinessSite: true,
          recommendation: 'Add your business address using Schema.org PostalAddress and display it visibly on the page',
        },
      };
    }

    return {
      ruleId: 'eeat-physical-address',
      status: 'pass',
      score: 100,
      message: 'No physical address found (may not be required for this site type)',
      details: {
        hasAddress: false,
        isBusinessSite: false,
        recommendation: 'Consider adding a physical address if you operate a business to build trust',
      },
    };
  },
});

/** The legal notice some countries require, which has to give the address */
const IMPRINT = { text: /\b(?:impressum|imprint)\b|^(?:mentions\s+legales|aviso\s+legal|note\s+legali)$/i, path: /\/(?:impressum|imprint|mentions-legales|aviso-legal|note-legali)(?:\.\w+)?$/i };
const CONTACT = { text: /^contact(?:\s+(?:us|details|information))?$/i, path: /\/(?:contact(?:-?us)?|iletisim|bize-ulasin|kontakt|contactez-nous|contacto|contato|contatti)(?:\.\w+)?$/i };

/**
 * The page of this site that would give the address: its imprint, else its
 * contact page. A site gives its address once, so it is judged there and not
 * again on every page that links it. The imprint itself defers to no page, the
 * contact page only to the imprint.
 */
function addressPage(context: AuditContext): { href: string; text: string } | null {
  const { $ } = context;
  const page = finalUrlOf(context);
  const here = pathOf(page, page) ?? '';
  if (IMPRINT.path.test(foldHref(here))) return null;
  const kinds = CONTACT.path.test(foldHref(here)) ? [IMPRINT] : [IMPRINT, CONTACT];
  for (const kind of kinds) {
    for (const el of $('a[href]').toArray()) {
      const href = $(el).attr('href') ?? '';
      const text = $(el).text().replace(/\s+/g, ' ').trim();
      const path = pathOf(href, page);
      if (href.startsWith('#') || path === null || path === here || leadsToOwnSite(context, href) !== true) continue;
      const named = kind.text.test(foldAccents(text)) || (kind === CONTACT && everyLanguage(CONTACT_LINK_TEXT).some((pattern) => pattern.test(text)));
      if (named || kind.path.test(foldHref(path))) return { href, text: text.slice(0, 50) || path };
    }
  }
  return null;
}

/**
 * Whether an element is a menu entry that only borrows the word for its class:
 * `<li class="shop-meta"><a href="/community/">Community</a>`. It holds one link,
 * and neither the link, its text nor a class of its own (`shop`) names a shop.
 */
function isOtherMenuEntry($: AuditContext['$'], el: Element, word: string): boolean {
  if (el.name !== 'li' || ($(el).attr('class') ?? '').toLowerCase().split(/\s+/).includes(word)) return false;
  const links = $(el).find('a[href]');
  return links.length === 1 && $(el).find('form, button, input').length === 0 && !new RegExp(word, 'i').test(`${links.attr('href')} ${$(el).text()}`);
}

/**
 * Whether the page is a business's that sells or takes bookings. "product" alone
 * does not say so: a magazine names its review cards that.
 */
function sellsSomething(context: AuditContext): boolean {
  const { $ } = context;
  // The links of an element, or the one it stands in
  const linksOf = (el: Element): string[] => ($(el).closest('a[href]').length > 0 ? $(el).closest('a[href]') : $(el).find('a[href]')).toArray().map((link) => $(link).attr('href') ?? '');
  // A button to an app store, a card of a theme others sell: the seller is there
  const isSoldElsewhere = (el: Element): boolean => {
    const links = linksOf(el);
    return links.length > 0 && $(el).find('form, button').length === 0 && links.every((href) => leadsToAnotherSite(context, href));
  };
  if ($('form[action*="checkout"]').length > 0) return true;
  if (['cart', 'shop', 'booking', 'appointment'].some((word) => shopParts($, word).some((el) => !isOtherMenuEntry($, el, word) && !isSoldElsewhere(el)))) return true;
  // A theme of the shop platform names every section so; an app button of the same name is on other pages too
  if (namedWith($, 'shopify-section').length > 0) return true;
  if (shopParts($, 'store').some((el) => !/(?:app|play|web|google)[-_]?store/i.test($(el).attr('class') ?? '') && !isSoldElsewhere(el))) return true;
  const products = namedWith($, 'product').filter((el) => linksOf(el).length > 0);
  if (products.length > 0 && products.every(isSoldElsewhere)) return false;
  return namedWith($, 'product').length > 0 && (namedWith($, 'price').length > 0 || $('[itemprop="price"]').length > 0);
}
