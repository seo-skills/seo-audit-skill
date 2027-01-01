import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, notMeasured } from '../define-rule.js';
import { PRIVACY_LINK_TEXT, everyLanguage } from '../local-phrases.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { isBotProtection } from '../../pages/bot-protection.js';
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { foldAccents, foldHref } from './fold-accents.js';
import { EXPLAINS, legalHubLink, namesLegalPage, pathOf } from './legal-link.js';
import { NOT_THE_SITE, leadsToAnotherSite, linksNeedRender } from './page-elements.js';

/**
 * Privacy policy link detection patterns. Text and hrefs are matched with
 * their accents removed (see `foldAccents`), so patterns are written without
 * them.
 */
const PRIVACY_PATTERNS = {
  // Link text patterns (case insensitive)
  linkText: [
    /privacy\s*policy/i,
    /privacy\s*notice/i,
    /privacy\s*statement/i,
    /data\s*protection/i,
    /\bprivacy\s*(?:&|and)\s*terms\b/i,
    /^\s*data\s*privacy\b/i,
    // "Protection and Processing of Personal Data", "Information Text Regarding Personal Data"
    /\b(?:protection|processing|information|notice|policy|clarification)\b[^.?!]{0,30}\bpersonal\s*data\b/i,
    ...everyLanguage(PRIVACY_LINK_TEXT),
  ],
  // URL path patterns
  urlPaths: [
    /\/privacy[-_]?policy/i,
    /\/privacy[-_]?notice/i,
    /\/legal\/privacy/i,
    /\/data[-_]?protection/i,
    /\/(?:policy-on-the-)?protection-(?:and-processing-)?of-personal-data/i,
    /\/datenschutz/i,
  ],
  // Common privacy policy URLs
  urls: [
    'privacy-policy',
    'privacy_policy',
    'privacypolicy',
    'legal/privacy',
    'policies/privacy',
    'data-protection',
    'kvkk', // Turkish
    'aydinlatma-metni', // Turkish
  ],
  // Words common enough to need reading in their place, see `namesLegalPage`
  words: ['privacy'],
  // The same word in Spanish, Portuguese, French and Turkish. `/privacidad-en-linea`
  // is advice for parents, `/politica-de-privacidad` the policy
  localWords: /privacidade?|confidentialite|gizlilik/i,
};

/** The posts that carry a tag: `/podcast/tag/privacy` lists episodes about privacy */
const TAGGED = /\/(?:tags?|etiket(?:ler)?|topics?|categor(?:y|ies)|kategori(?:ler)?)\/[^/]+\/?$/i;

/** What a policy's address says beside the word, or nothing beside it */
const SAYS_POLICY = /polit|polic|aviso|declara|notice|statement|charte|protection|cookie|legal|bildirim|sozlesme|kvkk|ilke|metni/i;

function namesLocalPolicy(href: string, inFooter: boolean): boolean {
  return href.split(/[/?&=#.]+/).some((part) => {
    const word = part.match(PRIVACY_PATTERNS.localWords)?.[0];
    return word !== undefined && (inFooter || part.length === word.length || SAYS_POLICY.test(part));
  });
}

/**
 * Looks for a link to a privacy policy (E-E-A-T trust signal)
 *
 * A privacy policy demonstrates transparency and builds trust.
 * It's also legally required in many jurisdictions (GDPR, CCPA).
 * Best practice is to link from every page footer.
 *
 * @see https://gdpr.eu/privacy-notice/
 * @see https://oag.ca.gov/privacy/ccpa
 */
export const privacyPolicyRule = defineRule({
  id: 'eeat-privacy-policy',
  name: 'Privacy Policy',
  description: 'Checks that a privacy policy is linked, ideally from the footer',
  category: 'eeat',
  weight: 8,

  run(context: AuditContext): RuleResult {
    const { $ } = context;
    const foundLinks: Array<{ href: string; text: string; location: string }> = [];

    // Check all links
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const text = $(el).text().trim();
      const ariaLabel = $(el).attr('aria-label') || '';
      const title = $(el).attr('title') || '';
      const combinedText = foldAccents(`${text} ${ariaLabel} ${title}`);
      const foldedHref = foldHref(href);

      const inFooter = detectLocation($, el) === 'footer';
      // The privacy policy of a service the page names (a captcha, a partner) is
      // not this site's. One kept with an outside service is linked from the footer
      if (!inFooter && leadsToAnotherSite(context, href)) return;
      // "How to add a privacy policy" explains one
      const path = pathOf(foldedHref, baseUrlOf(context)) ?? '';
      if (/\/how-to-/i.test(path) || TAGGED.test(path)) return;

      // Check link text. A link to an article or a document may say the words in
      // passing, so there the address has to name the policy too
      const saysPolicy = inFooter || !EXPLAINS.test(foldedHref);
      for (const pattern of PRIVACY_PATTERNS.linkText) {
        if (saysPolicy && pattern.test(combinedText)) {
          const location = detectLocation($, el);
          foundLinks.push({ href, text: text.slice(0, 50), location });
          return;
        }
      }

      // Check URL path
      for (const pattern of PRIVACY_PATTERNS.urlPaths) {
        if (pattern.test(foldedHref)) {
          const location = detectLocation($, el);
          foundLinks.push({ href, text: text.slice(0, 50), location });
          return;
        }
      }

      // Check common URLs
      const hrefLower = foldedHref.toLowerCase();
      const location = detectLocation($, el);
      if (
        PRIVACY_PATTERNS.urls.some((url) => hrefLower.includes(url)) ||
        namesLocalPolicy(hrefLower, location === 'footer') ||
        PRIVACY_PATTERNS.words.some((word) => namesLegalPage(hrefLower, word, location === 'footer'))
      ) {
        foundLinks.push({ href, text: text.slice(0, 50), location });
      }
    });

    // Check for schema.org markup
    const hasSchemaPrivacy = $('script[type="application/ld+json"]').filter((_, el) => {
      const content = $(el).html() || '';
      return /privacyPolicy|privacy.?policy/i.test(content);
    }).length > 0;

    if (foundLinks.length > 0) {
      const inFooter = foundLinks.some((link) => link.location === 'footer');

      return {
        ruleId: 'eeat-privacy-policy',
        status: 'pass',
        score: 100,
        message: `Privacy policy link found${inFooter ? ' in footer' : ''} (${foundLinks.length} link${foundLinks.length > 1 ? 's' : ''})`,
        details: {
          hasPrivacyPolicy: true,
          inFooter,
          hasSchemaMarkup: hasSchemaPrivacy,
          links: foundLinks.slice(0, 3),
        },
      };
    }

    const hub = legalHubLink(context, 'privacy');
    if (hub && !hub.empty) {
      return notMeasured(
        'eeat-privacy-policy',
        `No link names a privacy policy; the footer's "${hub.text}" page may hold it, which this page does not show`,
        { hasPrivacyPolicy: false, legalPage: hub.href },
        'could-not-verify'
      );
    }

    if (isBotProtection(context)) {
      return notMeasured('eeat-privacy-policy', NOT_THE_SITE, { hasPrivacyPolicy: false }, 'could-not-verify');
    }

    if (linksNeedRender(context)) {
      return notMeasured(
        'eeat-privacy-policy',
        'This page is built by a script and was not rendered, so whether it links a privacy policy is not known; rerun with --render',
        { hasPrivacyPolicy: false },
        'needs-render'
      );
    }

    // No privacy policy link found
    return {
      ruleId: 'eeat-privacy-policy',
      status: 'warn',
      score: 50,
      message: hub
        ? `No link names a privacy policy, and the footer's "${hub.text}" page has none`
        : 'No privacy policy link found - important for trust and legal compliance',
      details: {
        hasPrivacyPolicy: false,
        ...(hub && { legalPage: hub.href }),
        recommendation: 'Add a link to your privacy policy on every page, for example in the footer',
      },
    };
  },
});

/**
 * Detect if element is in header, footer, or main content
 */
function detectLocation($: CheerioAPI, el: Element): string {
  const parents = $(el).parents();

  for (let i = 0; i < parents.length; i++) {
    const parent = parents.eq(i);
    const tagName = parent.prop('tagName')?.toLowerCase() || '';
    const className = parent.attr('class')?.toLowerCase() || '';
    const id = parent.attr('id')?.toLowerCase() || '';
    const role = parent.attr('role')?.toLowerCase() || '';

    if (
      tagName === 'footer' ||
      role === 'contentinfo' ||
      className.includes('footer') ||
      id.includes('footer')
    ) {
      return 'footer';
    }

    if (
      tagName === 'header' ||
      role === 'banner' ||
      className.includes('header') ||
      id.includes('header')
    ) {
      return 'header';
    }

    if (
      tagName === 'nav' ||
      role === 'navigation' ||
      className.includes('nav')
    ) {
      return 'navigation';
    }
  }

  return 'body';
}
