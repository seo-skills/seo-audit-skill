import type { CheerioAPI } from 'cheerio';
import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, notMeasured } from '../define-rule.js';
import { REPLIES } from '../eeat/page-elements.js';

/**
 * Cookie consent detection patterns
 */
const CONSENT_PATTERNS = {
  // Common consent management platforms
  platforms: [
    'cookieyes',
    'onetrust',
    'cookiebot',
    'termly',
    'quantcast',
    'trustarc',
    'cookiepro',
    'iubenda',
    'osano',
    'civic-cookie',
    'cookie-law-info',
    'cookie-notice',
    'gdpr-cookie',
    'cookie-consent',
    'cookie-banner',
    'cookie-bar',
    'cookies-eu',
    'eucookie',
  ],
  // Class/ID patterns for consent elements
  elements: [
    /cookies?[-_]?consent/i,
    /cookies?[-_]?banner/i,
    /cookies?[-_]?notice/i,
    /cookies?[-_]?modal/i,
    /cookies?[-_]?popup/i,
    /cookies?[-_]?bar/i,
    /gdpr[-_]?consent/i,
    /gdpr[-_]?banner/i,
    /gdpr[-_]?notice/i,
    /consent[-_]?banner/i,
    /consent[-_]?modal/i,
    /consent[-_]?popup/i,
    /privacy[-_]?banner/i,
    /cc[-_]?banner/i,
    /cc[-_]?window/i,
  ],
  // Button text patterns
  buttons: [
    /accept.*cookie/i,
    /accept.*all/i,
    /agree.*cookie/i,
    /cookie.*accept/i,
    /cookie.*agree/i,
    /cookie.*settings/i,
    /manage.*cookie/i,
    /customize.*cookie/i,
    /preferences/i,
    /decline.*cookie/i,
    /reject.*cookie/i,
  ],
  // Script sources
  scripts: [
    'cookieyes.com',
    'onetrust.com',
    'cookiebot.com',
    'termly.io',
    'quantcast.com',
    'trustarc.com',
    'iubenda.com',
    'osano.com',
    'civiccomputing.com',
    'usercentrics.eu',
    'privacy-center.org',
    'consentmanager.net',
    'cookiehub.net',
    'cookieinformation.com',
    'cookiefirst.com',
    'axept.io',
    'efilli.com',
  ],
};

/** Where the usual trackers are loaded from; an inline snippet names it too */
const TRACKERS =
  /googletagmanager\.com|google-analytics\.com|connect\.facebook\.net|static\.hotjar\.com|cdn\.mxpnl\.com|cdn\.segment\.com|clarity\.ms\/tag|mc\.yandex\.ru|bat\.bing\.com|analytics\.tiktok\.com/i;
const TRACKER_SCRIPTS =
  'script[src*="googletagmanager"], script[src*="google-analytics"], script[src*="analytics"], script[src*="facebook"], script[src*="hotjar"], script[src*="mixpanel"]';

/** Whether a page loads a tracker: with a script's address, an inline loader, or the frame for browsers without scripts */
function loadsTracker($: CheerioAPI): boolean {
  return (
    $(TRACKER_SCRIPTS).length > 0 ||
    $('script:not([src])').toArray().some((el) => !/json/i.test($(el).attr('type') ?? '') && TRACKERS.test($(el).html() ?? '')) ||
    $('noscript').toArray().some((el) => /<(?:iframe|img)\b/i.test($(el).html() ?? '') && TRACKERS.test($(el).html() ?? ''))
  );
}

/** A container fills itself after the page has loaded: with trackers, and often with the consent banner */
const TAG_MANAGERS = /googletagmanager\.com\/(?:gtm\.js|ns\.html)|cdn\.segment\.com/i;
/** What an inline script needs to add something to the page */
const ADDS_TO_PAGE = /createElement|appendChild|insertBefore|insertAdjacent|innerHTML|document\.write|import\s*\(|import\s+['"{]|load\w*Script|\$\.getScript/i;

/**
 * Whether a script of this page may add a banner its HTML does not show: a tag
 * manager, or any script that is not a known tracker. A site's own bundle does
 * it as often as a consent service.
 */
function mayAddBanner($: CheerioAPI): boolean {
  return $('script, noscript').toArray().some((el) => {
    if (/json|template/i.test($(el).attr('type') ?? '')) return false;
    const src = $(el).attr('src');
    const text = src ?? $(el).html() ?? '';
    if (TAG_MANAGERS.test(text)) return true;
    if (el.name === 'noscript' || TRACKERS.test(text)) return false;
    return src !== undefined || ADDS_TO_PAGE.test(text);
  });
}

/**
 * Checks for cookie consent mechanism presence
 *
 * Cookie consent is legally required in many jurisdictions (GDPR, ePrivacy)
 * for sites that use non-essential cookies. This rule detects common
 * consent management platforms and custom implementations.
 *
 * @see https://gdpr.eu/cookies/
 * @see https://www.cookieyes.com/documentation/
 */
export const cookieConsentRule = defineRule({
  id: 'legal-cookie-consent',
  name: 'Cookie Consent',
  description: 'Checks for cookie consent mechanism presence',
  category: 'legal',
  weight: 15,

  run(context: AuditContext): RuleResult {
    // Banners and trackers are both added by scripts: the rendered page has them,
    // where the audit made one
    const pages = context.rendered$ ? [context.$, context.rendered$] : [context.$];
    const detected: string[] = [];
    const issues: string[] = [];

    for (const $ of pages) {
      // Check for consent platform scripts
      $('script[src]').each((_, el) => {
        const src = $(el).attr('src') || '';
        for (const platform of CONSENT_PATTERNS.scripts) {
          if (src.includes(platform)) {
            detected.push(`Script: ${platform}`);
            return;
          }
        }
      });

      // Check for consent elements by class/ID
      $('[class], [id]').each((_, el) => {
        // WordPress asks a commenter whether to remember their name: `comment-form-cookies-consent`
        if ($(el).closest(REPLIES).length > 0) return;
        const className = $(el).attr('class') || '';
        const id = $(el).attr('id') || '';
        const combined = `${className} ${id}`.toLowerCase();

        // Check platform names in classes/IDs
        for (const platform of CONSENT_PATTERNS.platforms) {
          if (combined.includes(platform)) {
            detected.push(`Element: ${platform}`);
            return;
          }
        }

        // Check element patterns
        for (const pattern of CONSENT_PATTERNS.elements) {
          if (pattern.test(combined)) {
            detected.push(`Element: ${combined.match(pattern)?.[0] || 'consent element'}`);
            return;
          }
        }
      });

      // Check for consent-related buttons
      $('button, a, [role="button"]').each((_, el) => {
        const text = $(el).text().trim();
        for (const pattern of CONSENT_PATTERNS.buttons) {
          if (pattern.test(text)) {
            detected.push(`Button: "${text.slice(0, 30)}..."`);
            return;
          }
        }
      });

      // Check for inline scripts with consent logic
      $('script:not([src])').each((_, el) => {
        const content = $(el).html() || '';
        // A lazy loader names the service: loadScriptLazy('https://bundles.efilli.com/site.js')
        const platform = CONSENT_PATTERNS.scripts.find((name) => new RegExp(`//(?:[\\w-]+\\.)*${name.replace('.', '\\.')}/`).test(content));
        if (platform && !/json/i.test($(el).attr('type') ?? '')) {
          detected.push(`Script: ${platform}`);
          return false;
        }
        if (
          /cookie.?consent|gdpr.?consent|accept.?cookies|cookie.?banner/i.test(content) &&
          content.length < 50000 // Avoid scanning huge scripts
        ) {
          detected.push('Inline consent script');
          return false; // Stop after first match
        }
      });
    }

    // Deduplicate detections
    const uniqueDetected = [...new Set(detected)];

    if (uniqueDetected.length > 0) {
      return {
        ruleId: 'legal-cookie-consent',
        status: 'pass',
        score: 100,
        message: `Cookie consent mechanism detected (${uniqueDetected.length} indicator${uniqueDetected.length > 1 ? 's' : ''})`,
        details: {
          detected: uniqueDetected.slice(0, 5), // Limit to 5 for readability
          hasConsent: true,
        },
      };
    }

    // Check if the site likely needs consent (has tracking/analytics)
    const hasTracking = pages.some(loadsTracker);

    if (hasTracking && !context.rendered$ && mayAddBanner(context.$)) {
      return notMeasured(
        'legal-cookie-consent',
        "Trackers are loaded and the HTML shows no consent banner, but the page's scripts may add one; audit with a render to see",
        { hasConsent: false, hasTracking: true },
        'needs-render'
      );
    }

    if (hasTracking) {
      issues.push('Tracking scripts detected but no cookie consent mechanism found');
      return {
        ruleId: 'legal-cookie-consent',
        status: 'warn',
        score: 50,
        message: 'No cookie consent mechanism detected (tracking scripts present)',
        details: {
          hasConsent: false,
          hasTracking: true,
          issues,
        },
      };
    }

    // No consent mechanism found, but may not be required
    return {
      ruleId: 'legal-cookie-consent',
      status: 'pass',
      score: 100,
      message: 'No cookie consent mechanism detected (may not be required if no tracking cookies used)',
      details: {
        hasConsent: false,
        hasTracking: false,
      },
    };
  },
});
