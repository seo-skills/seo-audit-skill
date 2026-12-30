import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { renderedGoogleTags, tagCode, tagIdsInData } from './google-tags.js';

const GOOGLE_TAG = /googletagmanager\.com|google-analytics\.com|\bG-[A-Z0-9]{8,}\b|\bUA-\d+-\d+\b/;
/** A call of the tag's function: a sign of a tag only in code that runs */
const TAG_CALL = /gtag\s*\(/;
/** A Tag Manager container: consent is usually set inside it, by its settings or a consent tag, where the page does not show it */
const TAG_MANAGER = /googletagmanager\.com\/(?:gtm\.js|ns\.html)|\bGTM-[A-Z0-9]{4,}\b/;
/** A Google tag the page configures itself, outside any container */
const OWN_TAG = /gtag\s*\(\s*['"]config['"]|\bga\s*\(\s*['"]create['"]/;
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
    if (!GOOGLE_TAG.test(code) && !TAG_MANAGER.test(code) && !TAG_CALL.test(tagCode(context.$, { calledOnly: true }))) {
      const added = [...renderedGoogleTags(context), ...tagIdsInData(context.$)];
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
      return pass('technical-consent-mode', 'No Google tag found', { googleTag: false });
    }
    if (CONSENT.test(context.html)) {
      return pass('technical-consent-mode', 'Google tag is paired with a consent update', {
        googleTag: true,
        consent: true,
      });
    }
    if (TAG_MANAGER.test(code) && !OWN_TAG.test(code)) {
      return notMeasured(
        'technical-consent-mode',
        'The page loads Google Tag Manager; whether its container sets consent cannot be read from the page',
        { googleTag: true, tagManager: true },
        'could-not-verify'
      );
    }
    return warn('technical-consent-mode', 'Google tag is present and no consent update was found', {
      googleTag: true,
      consent: false,
      recommendation:
        "Call gtag('consent', 'default', ...) with ad_storage, ad_user_data, and ad_personalization before the tag loads.",
    });
  },
});
