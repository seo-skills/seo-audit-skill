import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { onErrorScreen } from '../error-screen.js';
import { STREAMED_METADATA, findOgTag, hasOpenGraphTags, isStreamedTag, nameAttributeMessage } from './open-graph.js';
import { headTags$, isShareTag, sharedInBody, withHeadBreakNote } from '../htmlval/head-source.js';

/**
 * Rule: Check that an og:title meta tag is written in <head>
 *
 * Only tags written in the head source count (from <head> to </head>): share
 * previews read the head, and a tag written in <body> is reported by
 * social-tags-in-body instead.
 *
 * This rule owns a page with no Open Graph tags at all: og:title is the first
 * of the four properties The Open Graph protocol (https://ogp.me/) requires,
 * and the missing block is one decision, so the other Open Graph rules are
 * not applicable there. Without the tags, unfurlers guess the title,
 * description and image from the page (Meta for Developers, "A Guide to
 * Sharing for Webmasters").
 */
const check = defineRule({
  id: 'social-og-title',
  name: 'Open Graph Title',
  description: 'Checks that a <meta property="og:title"> tag is written in <head>',
  category: 'social',
  weight: 1,
  run: async (context: AuditContext) => {
    const error = onErrorScreen('social-og-title', context);
    if (error) return error;
    // Only tags written in <head> count: share previews do not read <body>
    const $ = headTags$(context);
    const tag = findOgTag($, 'og:title');

    if (!tag) {
      if (isStreamedTag(context, 'og:title')) {
        return notMeasured('social-og-title', `og:title is written in <body> here. ${STREAMED_METADATA}`, { found: false, inBody: true }, 'could-not-verify');
      }
      const inBody = sharedInBody(context, 'og:title') ? '; one is written in <body>, where share previews do not read it' : '';
      if (!hasOpenGraphTags($)) {
        return fail(
          'social-og-title',
          `No Open Graph tags in <head>: share previews will guess the title, description and image${inBody}`,
          { found: false, openGraphTags: false }
        );
      }
      return fail('social-og-title', `No <meta property="og:title"> tag found in <head>${inBody}`, { found: false });
    }

    const content = tag.content;

    if (!content) {
      return fail(
        'social-og-title',
        'Open Graph title tag exists but has no content',
        { found: true, empty: true }
      );
    }

    if (tag.attribute === 'name') {
      return warn(
        'social-og-title',
        nameAttributeMessage('Open Graph title', 'og:title'),
        { found: true, ogTitle: content, attribute: 'name' }
      );
    }

    return pass(
      'social-og-title',
      'Open Graph title tag is present',
      { found: true, ogTitle: content }
    );
  },
});

/** A note when the tag is written after something that closed <head> early */
export const ogTitleRule = withHeadBreakNote(check, isShareTag('og:title'), 'og:title tag');
