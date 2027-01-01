import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { onErrorScreen } from '../error-screen.js';
import { findOgTag, hasOpenGraphTags, nameAttributeMessage, NO_OPEN_GRAPH_TAGS } from './open-graph.js';
import { headTags$, isShareTag, sharedInBody, withHeadBreakNote } from '../htmlval/head-source.js';

/**
 * Rule: Check that an og:description meta tag is written in <head>
 *
 * Only tags written in the head source count (from <head> to </head>): share
 * previews read the head, and a tag written in <body> is reported by
 * social-tags-in-body instead.
 *
 * A missing og:description warns: The Open Graph protocol (https://ogp.me/)
 * lists it under optional metadata, though Meta's sharing guide counts it
 * among the basic tags. On a page with no Open Graph tags at all the rule is
 * not applicable; social-og-title reports the missing block.
 */
const check = defineRule({
  id: 'social-og-description',
  name: 'Open Graph Description',
  description: 'Checks that a <meta property="og:description"> tag is written in <head>',
  category: 'social',
  weight: 1,
  run: async (context: AuditContext) => {
    const error = onErrorScreen('social-og-description', context);
    if (error) return error;
    // Only tags written in <head> count: share previews do not read <body>
    const $ = headTags$(context);
    const tag = findOgTag($, 'og:description');

    if (!tag) {
      if (!hasOpenGraphTags($)) {
        return notMeasured('social-og-description', NO_OPEN_GRAPH_TAGS, { found: false }, 'not-applicable');
      }
      return warn(
        'social-og-description',
        `No <meta property="og:description"> tag found in <head>${sharedInBody(context, 'og:description') ? '; one is written in <body>, where share previews do not read it' : ''}`,
        { found: false }
      );
    }

    const content = tag.content;

    if (!content) {
      return fail(
        'social-og-description',
        'Open Graph description tag exists but has no content',
        { found: true, empty: true }
      );
    }

    if (tag.attribute === 'name') {
      return warn(
        'social-og-description',
        nameAttributeMessage('Open Graph description', 'og:description'),
        { found: true, ogDescription: content, attribute: 'name' }
      );
    }

    return pass(
      'social-og-description',
      'Open Graph description tag is present',
      { found: true, ogDescription: content }
    );
  },
});

/** A note when the tag is written after something that closed <head> early */
export const ogDescriptionRule = withHeadBreakNote(check, isShareTag('og:description'), 'og:description tag');
