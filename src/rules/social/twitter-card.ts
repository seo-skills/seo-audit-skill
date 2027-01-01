import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { onErrorScreen } from '../error-screen.js';
import { headTags$, isShareTag, sharedInBody, withHeadBreakNote } from '../htmlval/head-source.js';
import { STREAMED_METADATA, isStreamedTag } from './open-graph.js';

/**
 * Valid Twitter card types
 */
const VALID_CARD_TYPES = [
  'summary',
  'summary_large_image',
  'app',
  'player',
] as const;

/**
 * Rule: Check that a twitter:card meta tag exists
 */
const check = defineRule({
  id: 'social-twitter-card',
  name: 'Twitter Card',
  description: 'Checks that a <meta name="twitter:card"> tag is written in <head> with a valid card type',
  category: 'social',
  weight: 1,
  run: async (context: AuditContext) => {
    const error = onErrorScreen('social-twitter-card', context);
    if (error) return error;
    // Only tags written in <head> count: share previews do not read <body>
    const $ = headTags$(context);
    // X's card parser falls back to `property=`, so a card declared that way
    // works; `social-twitter-attribute` reports the attribute
    const named = $('meta[name="twitter:card" i]');
    const twitterCardElement = named.length > 0 ? named : $('meta[property="twitter:card" i]');

    if (twitterCardElement.length === 0) {
      if (isStreamedTag(context, 'twitter:card')) {
        return notMeasured('social-twitter-card', `twitter:card is written in <body> here. ${STREAMED_METADATA}`, { found: false, inBody: true }, 'could-not-verify');
      }
      return fail(
        'social-twitter-card',
        `No <meta name="twitter:card"> tag found in <head>${sharedInBody(context, 'twitter:card') ? '; one is written in <body>, where share previews do not read it' : ''}`,
        { found: false }
      );
    }

    const content = twitterCardElement.first().attr('content')?.trim();

    if (!content) {
      return fail(
        'social-twitter-card',
        'Twitter card tag exists but has no content',
        { found: true, empty: true }
      );
    }

    if (!VALID_CARD_TYPES.includes(content as typeof VALID_CARD_TYPES[number])) {
      return warn(
        'social-twitter-card',
        `Twitter card type "${content}" is not a recognized type. Valid types: ${VALID_CARD_TYPES.join(', ')}`,
        { twitterCard: content, isValidType: false, validTypes: VALID_CARD_TYPES }
      );
    }

    return pass(
      'social-twitter-card',
      'Twitter card tag is present with a valid type',
      { found: true, twitterCard: content, isValidType: true }
    );
  },
});

/** A note when the tag is written after something that closed <head> early */
export const twitterCardRule = withHeadBreakNote(check, isShareTag('twitter:card'), 'twitter:card tag');
