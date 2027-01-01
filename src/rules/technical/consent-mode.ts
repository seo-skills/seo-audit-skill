import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { GA4_ID, optimizeIds, renderedGoogleTags, tagCode, tagIdsInData } from './google-tags.js';

/** An address a tag is loaded from, or its hits are sent to: the bare host name, as in a connection hint, is neither */
const TAG_ADDRESS = /googletagmanager\.com\/(?:gtag\b|gtm\.js|ns\.html)|google-analytics\.com\/(?:analytics|ga|gtag|(?:[gjr]\/)?collect)\b/;
/** An ID says which account a tag would report to, not that the page loads one */
const TAG_ID = new RegExp(String.raw`${GA4_ID}|\b(?:AW|DC)-\d{6,}|\bGT-(?=[A-Z]*\d)[A-Z0-9]{5,}\b|\bUA-\d+-\d+\b`, 'gu');
/** A call of the tag's function: a sign of a tag only in code that runs. `function gtag()` only defines it */
const TAG_CALL = /(?<!function\s+)\bgtag\s*\(/;
const TAG_DEFINED = /\bfunction\s+gtag\s*\(|\bgtag\s*=\s*function\b/;
/** A Tag Manager container: consent is usually set inside it, by its settings or a consent tag, where the page does not show it */
const TAG_MANAGER = /googletagmanager\.com\/(?:gtm\.js|ns\.html)|\bGTM-[A-Z0-9]{4,}\b/;
/** A Google tag the page configures itself, outside any container */
const OWN_TAG = /gtag\s*\(\s*['"]config['"]|\bga\s*\(\s*['"]create['"]/;
/** The same through gtag alone: Universal Analytics' own call reports to a service that is closed */
const GTAG_CONFIG = /gtag\s*\(\s*['"]config['"]/;
/** Hits the page's own script sends, past gtag */
const OWN_SENDER = /google-analytics\.com\/(?:g\/)?collect\b/;
/** The script of Universal Analytics */
const UNIVERSAL = /google-analytics\.com\/(?:analytics|ga)\.js/;
const CONSENT = /gtag\s*\(\s*['"]consent['"]|ad_user_data|ad_personalization|ad_storage/;

/**
 * Rule: Google consent mode
 *
 * Advertising tags in the EEA expect a consent update. Pages with no Google
 * tag, served or rendered, pass. Pages that call gtag('consent') or name the consent parameters pass.
 */
export const consentModeRule = defineRule({
  id: 'technical-consent-mode',
  name: 'Google Consent Mode',
  description: 'Checks that a page loading Google tags also includes a consent update',
  category: 'technical',
  weight: 3,
  run: (context: AuditContext) => {
    const code = tagCode(context.$);
    const live = tagCode(context.$, { calledOnly: true });
    const ids = [...new Set(code.match(TAG_ID) ?? [])];
    if (!TAG_ADDRESS.test(code) && !TAG_MANAGER.test(code) && !TAG_CALL.test(live)) {
      const added = [...new Set([...renderedGoogleTags(context), ...tagIdsInData(context.$), ...ids])];
      if (added.length > 0) {
        if (CONSENT.test(`${context.html}\n${context.renderedHtml ?? ''}`)) {
          return pass('technical-consent-mode', 'Google tag is paired with a consent update', { googleTag: true, consent: true, tags: added });
        }
        // The bundle that adds the tag is where its consent call would be too
        return notMeasured(
          'technical-consent-mode',
          "The page's own script adds a Google tag; whether that script also sets consent cannot be read from the page",
          { googleTag: true, tags: added },
          'could-not-verify'
        );
      }
      if (TAG_DEFINED.test(live)) {
        return notMeasured(
          'technical-consent-mode',
          'The page defines gtag() but neither calls it nor loads a tag; whether another script does cannot be read from the page',
          { googleTag: false, gtagDefined: true },
          'could-not-verify'
        );
      }
      return pass('technical-consent-mode', 'No Google tag found', { googleTag: false });
    }
    if (CONSENT.test(context.html)) {
      return pass('technical-consent-mode', 'Google tag is paired with a consent update', {
        googleTag: true,
        consent: true,
      });
    }
    // The ID of a Google Optimize experiment looks like a container's
    const hasContainer = TAG_MANAGER.test(optimizeIds(code).reduce((rest, id) => rest.replaceAll(id, ''), code));
    if (hasContainer && !OWN_TAG.test(live)) {
      return notMeasured(
        'technical-consent-mode',
        'The page loads Google Tag Manager; whether its container sets consent cannot be read from the page',
        { googleTag: true, tagManager: true },
        'could-not-verify'
      );
    }
    const sendsItself = OWN_SENDER.test(live) && !TAG_CALL.test(live);
    if (hasContainer && !GTAG_CONFIG.test(live) && !sendsItself && ids.length > 0 && ids.every((id) => id.startsWith('UA-'))) {
      return notMeasured(
        'technical-consent-mode',
        `The page loads Google Tag Manager; whether its container sets consent cannot be read from the page. Its own code configures only Universal Analytics (${ids.join(', ')}), which has processed no data since July 2024 and can be removed`,
        { googleTag: true, tagManager: true, universalAnalytics: true },
        'could-not-verify'
      );
    }
    if (!hasContainer && (ids.length > 0 ? ids.every((id) => id.startsWith('UA-')) : UNIVERSAL.test(code) && !TAG_CALL.test(live))) {
      return warn('technical-consent-mode', "Of Google's tags the page loads only Universal Analytics, which has processed no data since July 2024", {
        googleTag: true,
        consent: false,
        universalAnalytics: true,
        recommendation: 'Remove the Universal Analytics code. If it was the only source of your visitor numbers, set up Google Analytics 4 with a consent default before its tag loads; another analytics tool on the page can stay as it is.',
      });
    }
    if (sendsItself) {
      return warn('technical-consent-mode', "The page's own script sends data to Google Analytics, and no consent update was found", {
        googleTag: true,
        consent: false,
        recommendation: "The script does not use gtag, so gtag('consent') would do nothing: make the script wait for the visitor's consent before it sends anything.",
      });
    }
    return warn('technical-consent-mode', 'Google tag is present and no consent update was found', {
      googleTag: true,
      consent: false,
      recommendation:
        "Call gtag('consent', 'default', ...) with ad_storage, ad_user_data, and ad_personalization before the tag loads.",
    });
  },
});
