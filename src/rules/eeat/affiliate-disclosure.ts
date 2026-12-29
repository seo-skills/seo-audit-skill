import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule } from '../define-rule.js';
import { DISCLOSURE_TEXT, everyLanguage } from '../local-phrases.js';
import { leadsToOwnSite } from './page-elements.js';
import { bodyText as visibleBodyText } from '../content/utils/visible-text.js';

const SPONSORED_LINK = 'a[rel*="sponsored"]';

/**
 * Affiliate link patterns
 */
const AFFILIATE_PATTERNS = {
  // Common affiliate URL parameters
  urlParams: [
    /[?&](ref|affiliate|aff|partner|tracking|tag|aid|pid|clickid)=/i,
    // `utm_source=partnerships` is the campaign of a sponsor's banner
    /[?&]utm_source=(?:affiliates?|partners?)(?![a-z])/i,
  ],
  // Known affiliate networks
  networks: [
    /amazon\.\w+\/.*[?&]tag=/i,
    /shareasale\.com/i,
    /commission[-_]?junction|cj\.com/i,
    /rakuten(marketing|advertising)?/i,
    /awin\d*\.com/i,
    /impact\.com/i,
    /partnerize\.com/i,
    /flexoffers\.com/i,
    /clickbank\.(com|net)/i,
    /avantlink\.com/i,
    /pepperjam\.com/i,
    /linksynergy/i,
    /viglink|sovrn/i,
    /skimlinks/i,
  ],
  // Common affiliate link classes/attributes
  selectors: [
    SPONSORED_LINK,
    'a[rel*="nofollow"][href*="amazon"]',
    'a[class*="affiliate"]',
    'a[class*="partner-link"]',
    'a[data-affiliate]',
    'a[data-tracking]',
  ],
};

/**
 * Disclosure patterns (FTC compliant)
 */
const DISCLOSURE_PATTERNS = {
  explicit: [
    /affiliate\s*(link|disclosure|commission)/i,
    /we\s*(may\s+)?(earn|receive)\s*(a\s+)?commission/i,
    /paid\s*(partnership|promotion|sponsorship)/i,
    /sponsored\s+by/i,
    /\bthis\s+(?:(?:is|was)\s+(?:a\s+)?|(?:post|article|page|content|episode|video)\s+(?:is|was)\s+)sponsored/i,
    /this\s+(post|article|page)\s+(contains?|includes?)\s+affiliate/i,
    /commission\s+at\s+no\s+(extra|additional)\s+cost/i,
    /partner\s+links?/i,
    // Beside "Partner program" in the menu, which invites partners
    /(?:participa\w+|members?|enrolled)\b[^.]{0,60}\b(?:partner|affiliate|associates)\s+program/i,
    /advertising\s*disclosure/i,
    /material\s+connection/i,
    /compensated\s+for\s+(clicks?|purchases?|referrals?)/i,
    ...everyLanguage(DISCLOSURE_TEXT),
  ],
  ftcCompliant: [
    /ftc\s*(guidelines?|disclosure|complian)/i,
    /federal\s*trade\s*commission/i,
    /16\s*cfr\s*255/i, // FTC regulation
  ],
};

const SPONSORED_LABEL = /^[^\p{L}]*(?:sponsored(?:\s+(?:content|post|article))?|paid\s+(?:content|post|article))[^\p{L}]*$/iu;

/** The heading over a list of sponsors: "Sponsors", "Our sponsors", "Gold sponsors", "Sponsored by" */
const SPONSORS_HEADING = /^[^\p{L}]*(?:(?:thanks|thank\s+you)\s+to\s+)?(?:(?:our|the|all)\s+)?(?:\p{L}+\s+)?(?:sponsors|sponsored\s+by)[^\p{L}]*$/iu;

/**
 * Whether a link stands in a list under a heading that says who it is: a
 * sponsor. That is the disclosure of a logo with `rel="sponsored"`. Only the
 * last heading before the link counts, so "Sponsors" at the foot of a page
 * speaks for nothing above it or in another section.
 */
function isUnderSponsorsHeading($: CheerioAPI, el: Element): boolean {
  for (let node = $(el); node.length > 0 && !node.is('body'); node = node.parent()) {
    for (const before of node.prevAll().toArray()) {
      const heading = $(before).is('h1, h2, h3, h4, h5, h6') ? $(before) : $(before).find('h1, h2, h3, h4, h5, h6').last();
      if (heading.length > 0) return SPONSORS_HEADING.test(heading.text().replace(/\s+/g, ' '));
    }
  }
  return false;
}

/** The words before the link that credits a picture: "Image source: ", "(Photo credit: " */
const CREDIT = /\b(?:source|credits?|courtesy\s+of|(?:image|photo|picture|screenshot)\s+(?:by|from|via))\s*:?\s*$/i;

/**
 * Whether a link only credits the picture it stands under. Its `?ref=` is what
 * a gallery added to say where the visitor comes from, copied with the address.
 */
function creditsPicture($: CheerioAPI, el: Element): boolean {
  const before = el.prev?.type === 'text' ? el.prev.data : '';
  return CREDIT.test(before) && $(el).closest('figure, figcaption, [class*="caption" i], [class*="credit" i]').length > 0;
}

/**
 * Disclosure location selectors
 */
const DISCLOSURE_LOCATIONS = [
  '.disclosure',
  '.affiliate-disclosure',
  '.sponsored-disclosure',
  '.ftc-disclosure',
  '[class*="disclosure"]',
  '[id*="disclosure"]',
  '.notice',
  '.disclaimer',
  'aside',
];

/** The addresses a site forwards its affiliate links from: `/go/hosting`, `/recommends/tool` */
const FORWARDER = /\/(?:go|out|goto|away|recommends?|refer|redirect|aff|affiliate|visit|link)\//i;

/**
 * Checks that pages with affiliate or sponsored links disclose them
 *
 * When content contains affiliate links or sponsored content,
 * FTC guidelines require clear and conspicuous disclosure.
 * This builds trust and ensures legal compliance.
 *
 * @see https://www.ftc.gov/business-guidance/resources/disclosures-101-social-media-influencers
 */
export const affiliateDisclosureRule = defineRule({
  id: 'eeat-affiliate-disclosure',
  name: 'Affiliate Disclosure',
  description: 'Checks that pages with affiliate or sponsored links disclose them',
  category: 'eeat',
  weight: 5,

  run(context: AuditContext): RuleResult {
    const { $ } = context;

    // 1. Detect affiliate links
    const affiliateLinks: Array<{ href: string; type: string }> = [];

    // `rel="sponsored"` on a banner for the site's own newsletter earns nobody a commission
    const isOwnPage = (href: string): boolean => leadsToOwnSite(context, href) === true && !FORWARDER.test(href);

    // Check URL parameters
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      if (isOwnPage(href)) return;

      // Check URL parameters
      for (const pattern of AFFILIATE_PATTERNS.urlParams) {
        // `?ref=example.com` names the page a visitor came from, as utm_source does
        const named = href.replace(/([?&])ref=(?:https?(?::|%3A)[^&]*|[a-z0-9-]+(?:\.[a-z0-9-]+)+)(?=&|#|$)/gi, '$1');
        const tracked = creditsPicture($, el) && !/\bsponsored\b/i.test($(el).attr('rel') ?? '') ? named.replace(/([?&])ref=[^&#]*/gi, '$1') : named;
        if (pattern.test(tracked)) {
          affiliateLinks.push({ href: href.slice(0, 80), type: 'url-param' });
          return;
        }
      }

      // Check known affiliate networks
      for (const pattern of AFFILIATE_PATTERNS.networks) {
        if (pattern.test(href)) {
          affiliateLinks.push({ href: href.slice(0, 80), type: 'network' });
          return;
        }
      }
    });

    // Check affiliate selectors
    for (const selector of AFFILIATE_PATTERNS.selectors) {
      $(selector).each((_, el) => {
        const href = $(el).attr('href') || '';
        if (isOwnPage(href)) return;
        if (selector === SPONSORED_LINK && isUnderSponsorsHeading($, el as Element)) return;
        if (!affiliateLinks.find((l) => l.href === href.slice(0, 80))) {
          affiliateLinks.push({ href: href.slice(0, 80), type: 'selector' });
        }
      });
    }

    // 2. Detect disclosures
    const bodyText = visibleBodyText($);
    const foundDisclosures: Array<{ location: string; text: string }> = [];

    // Check disclosure areas first
    for (const selector of DISCLOSURE_LOCATIONS) {
      $(selector).each((_, el) => {
        const text = $(el).text().trim();
        for (const pattern of DISCLOSURE_PATTERNS.explicit) {
          const match = text.match(pattern);
          if (match) {
            foundDisclosures.push({
              location: selector,
              text: match[0].slice(0, 80),
            });
            return;
          }
        }
      });
    }

    // Check full page for disclosures
    if (foundDisclosures.length === 0) {
      for (const pattern of DISCLOSURE_PATTERNS.explicit) {
        const match = bodyText.match(pattern);
        if (match) {
          foundDisclosures.push({
            location: 'body',
            text: match[0].slice(0, 80),
          });
          break;
        }
      }
    }

    // "Sponsored post" discloses where it stands alone, as a label. In a sentence
    // or a heading of the guidelines for writers it is an offer
    if (foundDisclosures.length === 0) {
      const label = $('body *').toArray().find((el) => el.children.length === 1 && el.children[0].type === 'text' && SPONSORED_LABEL.test(el.children[0].data) && !/^(?:h[1-6]|a|script|style|title|option)$/.test(el.name));
      if (label) foundDisclosures.push({ location: 'body', text: $(label).text().trim() });
    }

    // Check for FTC compliance mention
    let hasFtcMention = false;
    for (const pattern of DISCLOSURE_PATTERNS.ftcCompliant) {
      if (pattern.test(bodyText)) {
        hasFtcMention = true;
        break;
      }
    }

    // Check for disclosure page link
    const hasDisclosurePage = $('a[href*="disclosure"], a[href*="affiliate"], a[href*="sponsored"]')
      .filter((_, el) => {
        const text = $(el).text().toLowerCase();
        // "Responsible disclosure" is how to report a security hole
        return (text.includes('disclosure') && !/responsible|vulnerabilit|security/.test(text)) || text.includes('affiliate');
      }).length > 0;

    // Evaluate results
    const hasAffiliateContent = affiliateLinks.length > 0;
    const hasDisclosure = foundDisclosures.length > 0 || hasDisclosurePage;

    if (!hasAffiliateContent) {
      // No affiliate content detected
      if (hasDisclosure) {
        return {
          ruleId: 'eeat-affiliate-disclosure',
          status: 'pass',
          score: 100,
          message: 'Disclosure found (no affiliate links detected on this page)',
          details: {
            hasAffiliateLinks: false,
            hasDisclosure: true,
            disclosures: foundDisclosures.slice(0, 3),
          },
        };
      }

      return {
        ruleId: 'eeat-affiliate-disclosure',
        status: 'pass',
        score: 100,
        message: 'No affiliate or sponsored content detected',
        details: {
          hasAffiliateLinks: false,
          hasDisclosure: false,
        },
      };
    }

    // Has affiliate content
    if (hasDisclosure) {
      const isProminentDisclosure = foundDisclosures.some(
        (d) => d.location !== 'body' && d.location !== 'aside'
      );

      return {
        ruleId: 'eeat-affiliate-disclosure',
        status: 'pass',
        score: 100,
        message: `Affiliate disclosure found${hasFtcMention ? ' (FTC compliant language)' : ''}`,
        details: {
          hasAffiliateLinks: true,
          affiliateLinkCount: affiliateLinks.length,
          hasDisclosure: true,
          hasFtcMention,
          hasDisclosurePage,
          isProminentDisclosure,
          disclosures: foundDisclosures.slice(0, 3),
          affiliateLinks: affiliateLinks.slice(0, 5),
          ...(!isProminentDisclosure && {
            recommendation: 'Consider making disclosure more prominent (near top of content)',
          }),
        },
      };
    }

    // Affiliate content without disclosure
    return {
      ruleId: 'eeat-affiliate-disclosure',
      status: 'warn',
      score: 50,
      message: `${affiliateLinks.length} affiliate link${affiliateLinks.length > 1 ? 's' : ''} found without disclosure - FTC requires clear disclosure`,
      details: {
        hasAffiliateLinks: true,
        affiliateLinkCount: affiliateLinks.length,
        hasDisclosure: false,
        affiliateLinks: affiliateLinks.slice(0, 5),
        recommendation: 'Add a clear affiliate disclosure near the top of content. Example: "This post contains affiliate links. We may earn a commission at no extra cost to you."',
      },
    };
  },
});
