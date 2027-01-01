import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, notMeasured } from '../define-rule.js';
import { DISCLOSURE_TEXT, everyLanguage } from '../local-phrases.js';
import { registrableDomain } from '../../crawler/scope.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { leadsToAnotherSite } from './page-elements.js';
import { bodyText as visibleBodyText } from '../content/utils/visible-text.js';

const SPONSORED_LINK = 'a[rel*="sponsored"]';

/** Links the site itself marks as its affiliates' */
const AFFILIATE_LINK = 'a[class*="affiliate"], a[class*="partner-link"], a[data-affiliate]';

/** The hosts of affiliate networks. "cj.com" stands in "ridecj.com" too, so a name counts from its start */
const NETWORK_HOST =
  /(?:^|\.)(?:shareasale(?:-analytics)?\.com|commission-?junction\.com|cj\.com|rakuten(?:marketing|advertising)\.com|afl\.rakuten\.co\.jp|awin\d*\.com|impact\.com|partnerize\.com|flexoffers\.com|clickbank\.(?:com|net)|avantlink\.com|pepperjam\.com|linksynergy\.com|viglink\.com|sovrn\.(?:com|co)|skimlinks\.com|skimresources\.com)$/i;

/** Amazon's shop, not its cloud, its site for sellers or a company with the name in its own */
const AMAZON_SHOP = /^(?:(?:www|smile|m)\.)?amazon\.(?:com?\.)?[a-z]{2,3}$/i;

/** The partner's tag in a shop address: `tag=name-20`, and `/name-20` at the end of an old address */
const AMAZON_TAG = /[?&](?:tag|associatetag)=[^&#]|\/(?:exec\/obidos|o)\/.*\/[\w-]+-2\d(?:[/?#]|$)/i;

/** Shops whose `aid=` is the partner's number. Elsewhere it is often the number of an article */
const PARTNER_NUMBER = /(?:^|\.)(?:booking\.com|bookshop\.org)$/i;

/** Where a parameter that affiliates use says something else: the source of a ticket sale, a visitor's click */
const NO_AFFILIATES = /(?:^|\.)(?:eventbrite\.[a-z.]+|facebook\.com|instagram\.com|twitter\.com|x\.com|linkedin\.com|youtube\.com|pinterest\.[a-z.]+|github\.com|amazon\.(?:com?\.)?[a-z]{2,3}|nytimes\.com|(?:gov|edu|mil)(?:\.[a-z]{2})?)$/i;

/** A value that names a place on a page or a channel, by which a site counts its visitors, or a magazine's ISSN */
const PLACE = /^(?:(?:top|main|site|adv(?:anced)?)?[-_]?(?:nav(?:bar|igation)?|menu|header|footer|sidebar|banner|search|home(?:page)?|hero|toc)|newsletter|rss|email|blog|docs?|readme|producthunt|\d{4}-\d{3}[\dx])$/i;

const lettersOf = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/** What in the address says that whoever wrote the link is paid for a sale; null when nothing does */
function affiliateMark(context: AuditContext, href: string): 'network' | 'url-param' | 'ref' | null {
  let target: URL;
  try {
    target = new URL(href, baseUrlOf(context));
  } catch {
    return null;
  }
  if (NETWORK_HOST.test(target.hostname)) return 'network';
  if (AMAZON_SHOP.test(target.hostname)) return AMAZON_TAG.test(target.pathname + target.search) ? 'network' : null;
  if (PARTNER_NUMBER.test(target.hostname) && target.searchParams.get('aid')) return 'network';
  if (NO_AFFILIATES.test(target.hostname)) return null;

  // `pid`, `aid`, `tag`, `tracking` and `clickid` are the numbers of products, people and campaigns
  const ownName = lettersOf(registrableDomain(new URL(finalUrlOf(context)).hostname)?.split('.')[0] ?? '');
  // `example.org.hk` beside `example.org`: the same owner's address in another country
  if (ownName.length > 2 && lettersOf(registrableDomain(target.hostname)?.split('.')[0] ?? '') === ownName) return null;
  let ref = false;
  for (const [name, value] of target.searchParams) {
    if (/^(?:aff|affiliate|partner)$/i.test(name) && value !== '' && !PLACE.test(value)) return 'url-param';
    // `utm_source=partnerships` is the campaign of a sponsor's banner
    if (/^utm_source$/i.test(name) && /^(?:affiliates?|partners?)(?![a-z])/i.test(value)) return 'url-param';
    // `?ref=example.com` and `?ref=example-menu` name where a visitor came from, as utm_source does
    if (/^ref$/i.test(name) && value !== '' && !/^(?:https?:|[a-z0-9-]+(?:\.[a-z0-9-]+)+$)/i.test(value) && !PLACE.test(value) && !(ownName.length > 2 && lettersOf(value).includes(ownName))) ref = true;
  }
  // A partner's code and the name of the page a visitor comes from are written alike
  return ref ? 'ref' : null;
}

/** What kind of commission a disclosure speaks of: "a small percentage commission" */
const KIND_OF_COMMISSION = '(?:(?:small|modest|percentage|affiliate|referral|sales|\\d+(?:\\.\\d+)?\\s?%)\\s+)';

/**
 * A site that speaks of itself by its name: "Example receives a small percentage
 * commission from sales". A partner who "earns a 10% commission" is offered one,
 * and an artist receives one for a work, so a bare "commission" has to come from sales.
 */
const SITE_RECEIVES = new RegExp(
  `(?<!\\b(?:affiliates?|partners?|agents?|brokers?|sellers?|members?|who)\\s)\\b(?:earns|receives)\\s+(?:an?\\s+)?(?:${KIND_OF_COMMISSION}{1,3}commission\\b|commission\\s+(?:on|from)\\s+(?:\\w+\\s+){0,2}(?:sales?|purchases?|orders?)\\b)`,
  'i'
);

/**
 * Disclosure patterns (FTC compliant)
 */
const DISCLOSURE_PATTERNS = {
  explicit: [
    /affiliate\s*(link|disclosure|commission)/i,
    /we\s*(may\s+)?(earn|receive)\s*(a\s+)?commission/i,
    SITE_RECEIVES,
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

/** The badge on the link itself: "sponsor", "Sponsored", "Ad" */
const SPONSOR_BADGE = /^[^\p{L}]*(?:sponsor(?:ed)?|ad|advertisement|reklam|anzeige)[^\p{L}]*$/iu;

/** Whether a link marked as paid says so to the reader, in an element of its own inside it */
const wearsSponsorBadge = ($: CheerioAPI, el: Element): boolean =>
  $(el).is(SPONSORED_LINK) && $(el).find('*').toArray().some((part) => $(part).children().length === 0 && SPONSOR_BADGE.test($(part).text()));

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
 * Whether a link is the signature of whoever built the site: to the home page
 * of another one, with a campaign value that names the footer and this site,
 * `?utm_source=footer_www.example.com`. It counts visitors, and nobody is paid.
 */
function signsTheFooter(context: AuditContext, href: string): boolean {
  const own = registrableDomain(new URL(finalUrlOf(context)).hostname);
  if (!own || !URL.canParse(href, baseUrlOf(context))) return false;
  const target = new URL(href, baseUrlOf(context));
  const namesOwn = new RegExp(`(?<![a-z0-9])${own.replace(/\./g, '\\.')}(?![a-z0-9])`, 'i');
  return target.pathname === '/' && [...target.searchParams].some(([name, value]) => /^utm_/i.test(name) && /(?<![a-z])footer(?![a-z])/i.test(value) && namesOwn.test(value));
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
const FORWARDER = /\/(?:go|out|goto|away|recommends?|refer|redirect|aff|affiliate|visit|link)[/.]/i;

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
    /** Links with a `?ref=` and no other mark: they count with a link that is an affiliate's for certain, and prove nothing alone */
    const refLinks: string[] = [];

    // `rel="sponsored"` on a banner for the site's own newsletter earns nobody a commission
    const isOwnPage = (href: string): boolean => !leadsToAnotherSite(context, href) && !FORWARDER.test(href);

    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      if (isOwnPage(href) || wearsSponsorBadge($, el)) return;
      const sponsored = $(el).is(SPONSORED_LINK);
      const address = !sponsored && creditsPicture($, el) ? href.replace(/([?&])ref=[^&#]*/gi, '$1') : href;
      const mark = affiliateMark(context, address);
      const shownAs = $(el).is(AFFILIATE_LINK) ? 'selector' : sponsored && !isUnderSponsorsHeading($, el) && !signsTheFooter(context, href) ? 'sponsored' : null;
      const type = mark === 'ref' ? (shownAs ?? mark) : (mark ?? shownAs);
      const shown = href.slice(0, 80);
      if (type === 'ref') {
        refLinks.push(shown);
        return;
      }
      if (type === null || (type === 'sponsored' && affiliateLinks.some((link) => link.href === shown))) return;
      affiliateLinks.push({ href: shown, type });
    });

    const hasAffiliateContent = affiliateLinks.length > 0;
    if (hasAffiliateContent) affiliateLinks.push(...refLinks.map((href) => ({ href, type: 'url-param' })));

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

      if (refLinks.length > 0) {
        return notMeasured(
          'eeat-affiliate-disclosure',
          `${refLinks.length} link${refLinks.length > 1 ? 's carry' : ' carries'} a "ref" parameter, such as ${refLinks[0]}; whether it pays this site or only counts its visitors cannot be told from the address`,
          { hasAffiliateLinks: false, hasDisclosure: false, refLinks: refLinks.slice(0, 5) },
          'could-not-verify'
        );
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

    // A paid link is no affiliate link: the site may earn nothing when somebody buys
    const onlySponsored = affiliateLinks.every((link) => link.type === 'sponsored');
    const count = `${affiliateLinks.length} ${onlySponsored ? 'sponsored' : 'affiliate'} link${affiliateLinks.length > 1 ? 's' : ''}`;
    return {
      ruleId: 'eeat-affiliate-disclosure',
      status: 'warn',
      score: 50,
      message: onlySponsored
        ? `${count} marked rel="sponsored", but the page does not say that they are paid for`
        : `${count} found without disclosure - the FTC and other regulators require a clear one`,
      details: {
        hasAffiliateLinks: true,
        affiliateLinkCount: affiliateLinks.length,
        hasDisclosure: false,
        affiliateLinks: affiliateLinks.slice(0, 5),
        recommendation: onlySponsored
          ? 'Say beside the links that they are paid for, for example "Sponsored" or "Our sponsors"'
          : 'Where these links earn you a commission, say so near the top of the content. Example: "This post contains affiliate links. We may earn a commission at no extra cost to you."',
      },
    };
  },
});
