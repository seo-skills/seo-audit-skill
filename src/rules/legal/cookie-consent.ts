import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext, RuleResult } from '../../types.js';
import { CONSENT_SERVICES } from '../../pages/consent-code.js';
import { consentWindowName, isConsentWindow } from '../../pages/consent-window.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { defineRule, notMeasured } from '../define-rule.js';
import { COOKIE_SETTINGS_TEXT, everyLanguage } from '../local-phrases.js';
import { foldAccents } from '../eeat/fold-accents.js';
import { REPLIES } from '../eeat/page-elements.js';

const ID = 'legal-cookie-consent';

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
    'cookie-script',
    'cookiescript',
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
    /^(?:(?:manage|change|edit|update|set|save|customi[sz]e|your|my|our|cookies?|consent|privacy)\s+)*preferences$/i,
    /decline.*cookie/i,
    /reject.*cookie/i,
    ...everyLanguage(COOKIE_SETTINGS_TEXT),
  ],
  // Script sources
  scripts: CONSENT_SERVICES,
};

/** Longest text of a control; a sentence of an article that is a link says nothing of a banner */
const LONGEST_BUTTON = 80;

/** Data a framework hands its scripts: the page's own text and addresses, not code */
const PAGE_DATA = /^\s*(?:\(?\s*(?:self|window)\.__next_f\b|window\.__(?:NUXT|INITIAL_STATE|APOLLO_STATE|remixContext)\w*)/;
/** Consent named in code, and as a component in a framework's data: `"CookieConsent"`, not the words "GDPR Consent Form" or `/gdpr-consent-form` */
const CONSENT_IN_CODE = /cookie.?consent|gdpr.?consent|accept.?cookies|cookie.?banner/i;
const CONSENT_COMPONENT = /["']\w*(?:cookies?[-_]?(?:consent|banner)|gdpr[-_]?consent|accept[-_]?cookies)\w*\\?["']/i;

/** A site's own script named for its banner: `partials-cookie-script-popup-C9JlYmIY.js` */
const BANNER_SCRIPT = /cookies?[-_.]?(?:consent|banner|notice|script|popup|law|bar|manager)[^/]*\.m?js/i;

/** What an element is called: its class, its id, the component a script puts there, or its own tag */
function namesOf($: CheerioAPI, el: Element): string {
  const { class: className = '', id = '', 'data-component': component = '', 'data-module': module = '', 'data-controller': controller = '' } = el.attribs;
  const names = [className, component, module, controller, el.name.includes('-') ? el.name : ''];
  if (id === '') return names.join(' ').trim().toLowerCase();
  // A chapter on "Accessible Cookie Consent Prompts", or the section around it, has its id from the heading
  const heading = /^h[1-6]$/.test(el.name) ? $(el) : $(el).children('h1, h2, h3, h4, h5, h6').first();
  const words = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const fromHeading = /cookie|consent/i.test(id) && heading.length > 0 && $(el).find('button, input').length === 0 && words(heading.text()).startsWith(words(id));
  return [...names, fromHeading ? '' : id].join(' ').trim().toLowerCase();
}

/** The name of a consent window, unless {@link namesOf} left the id out */
function windowName($: CheerioAPI, el: Element, names: string): string | undefined {
  const name = isConsentWindow($, el) ? consentWindowName(el)?.toLowerCase() : undefined;
  return name !== undefined && names.split(/\s+/).includes(name) ? name : undefined;
}

/** Where the usual trackers are loaded from; an inline snippet names it too */
const TRACKERS =
  /googletagmanager\.com|google-analytics\.com|connect\.facebook\.net|static\.hotjar\.com|cdn\.mxpnl\.com|cdn\.segment\.com|clarity\.ms\/tag|mc\.yandex\.ru|bat\.bing\.com|analytics\.tiktok\.com|\bgtag\s*\(\s*['"]config['"]|['"]?gtm\.start\b/gi;
const TRACKER_SCRIPTS =
  'script[src*="googletagmanager"], script[src*="google-analytics"], script[src*="analytics"], script[src*="facebook"], script[src*="hotjar"], script[src*="mixpanel"]';

/** A script's address without its query, which can carry an account's id */
function scriptName(src: string, base: string): string {
  if (/^\s*(?:data|blob):/i.test(src)) return 'a script embedded in the page';
  try {
    const { host, pathname } = new URL(src, base);
    return `${host}${pathname}`;
  } catch {
    return src.split(/[?#]/)[0]!;
  }
}

/** What an inline snippet names: a host, or the call that starts Google's tag */
function snippetNames(code: string): string[] {
  return [...code.matchAll(TRACKERS)].map(([found]) => {
    const name = found.toLowerCase();
    return name.startsWith('gtag') ? "an inline gtag('config') call" : name.includes('gtm.start') ? 'an inline gtm.start snippet' : name.split('/')[0]!;
  });
}

/** The trackers a page loads: by a script's address, an inline loader, or the frame for browsers without scripts */
function trackersOf($: CheerioAPI, base: string): string[] {
  return [
    ...$(TRACKER_SCRIPTS).toArray().map((el) => scriptName($(el).attr('src') ?? '', base)),
    ...$('script:not([src])').toArray().flatMap((el) => (/json/i.test($(el).attr('type') ?? '') ? [] : snippetNames($(el).html() ?? ''))),
    ...$('noscript').toArray().flatMap((el) => (/<(?:iframe|img)\b/i.test($(el).html() ?? '') ? snippetNames($(el).html() ?? '') : [])),
  ];
}

/** Each tracker once: not the host again beside the address of a script on it */
function eachOnce(found: string[]): string[] {
  const names = [...new Set(found)];
  return names.filter((name) => !names.some((other) => other.startsWith(`${name}/`) || other.split('/')[0]!.endsWith(`.${name}`))).sort();
}

/** Trackers the message names; the details have them all */
const NAMED_TRACKERS = 3;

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
    if (el.name === 'noscript' || text.search(TRACKERS) >= 0) return false;
    return src !== undefined || ADDS_TO_PAGE.test(text);
  });
}

/**
 * Not measured, when a banner may exist that this audit had no way to see: the
 * page was not rendered and its scripts may add one, or the render was read
 * before a banner that one of its scripts names had appeared.
 */
function unseenBanner(context: AuditContext, trackers: string[]): RuleResult | undefined {
  const { rendered$, coverage, renderProblem } = context;
  const details = { hasConsent: false, hasTracking: trackers.length > 0, ...(trackers.length > 0 && { trackers }) };
  if (!rendered$) {
    if (!mayAddBanner(context.$)) return undefined;
    const seen = "The HTML shows no consent banner, but the page's scripts may add one";
    return renderProblem
      ? notMeasured(ID, `${seen}, and the page could not be rendered to see: ${renderProblem.message}`, details, 'could-not-verify')
      : notMeasured(ID, `${seen}; audit with a render to see`, details, 'needs-render');
  }
  const script = coverage?.js.find((file) => file.consent !== undefined);
  if (script) {
    return notMeasured(
      ID,
      `No consent banner was on the page when the render read it, about a second after it loaded, but a script of the page names one (${script.consent}): it may appear later, or only for some visitors. Open the page to see`,
      { ...details, script: script.url, names: script.consent },
      'could-not-verify'
    );
  }
  // Its scripts were not read, so what they may add is not known
  if (!coverage && mayAddBanner(rendered$)) {
    return notMeasured(ID, "The rendered page shows no consent banner, but what its scripts may add later could not be read", details, 'could-not-verify');
  }
  return undefined;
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
  id: ID,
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
        if (BANNER_SCRIPT.test(src)) detected.push(`Script: ${src.split('/').pop()?.slice(0, 60)}`);
      });

      // Check for consent elements by class/ID
      $('*').each((_, el) => {
        if (el.type !== 'tag') return;
        const combined = namesOf($, el);
        if (combined === '') return;
        const platform = CONSENT_PATTERNS.platforms.find((name) => combined.includes(name));
        const element = platform ?? (CONSENT_PATTERNS.elements.map((pattern) => combined.match(pattern)?.[0]).find(Boolean) ?? windowName($, el, combined));
        // WordPress asks a commenter whether to remember their name: `comment-form-cookies-consent`
        if (element && $(el).closest(REPLIES).length === 0) detected.push(`Element: ${element}`);
      });

      // Check for consent-related buttons
      $('button, a, [role="button"]').each((_, el) => {
        const text = foldAccents($(el).text().trim());
        if (text.length > LONGEST_BUTTON) return;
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
          (/json/i.test($(el).attr('type') ?? '') || PAGE_DATA.test(content) ? CONSENT_COMPONENT : CONSENT_IN_CODE).test(content) &&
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
        ruleId: ID,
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
    const base = baseUrlOf(context);
    const trackers = eachOnce(pages.flatMap(($) => trackersOf($, base)));

    const unseen = unseenBanner(context, trackers);
    if (unseen) return unseen;

    if (trackers.length > 0) {
      const more = trackers.length - NAMED_TRACKERS;
      const named = `${trackers.slice(0, NAMED_TRACKERS).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
      issues.push('Tracking scripts detected but no cookie consent mechanism found');
      return {
        ruleId: ID,
        status: 'warn',
        score: 50,
        message: `No cookie consent mechanism detected (tracking scripts: ${named}). Whether they set cookies was not checked: some analytics work without any`,
        details: {
          hasConsent: false,
          hasTracking: true,
          trackers,
          issues,
        },
      };
    }

    // No consent mechanism found, but may not be required
    return {
      ruleId: ID,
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
