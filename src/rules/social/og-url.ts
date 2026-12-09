import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { findOgTag, hasOpenGraphTags, nameAttributeMessage, NO_OPEN_GRAPH_TAGS } from './open-graph.js';
import { headTags$, isShareTag, sharedInBody, withHeadBreakNote } from '../htmlval/head-source.js';

/**
 * Validates if a string is a valid URL
 */
function isValidUrl(urlString: string): boolean {
  try {
    const url = new URL(urlString);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Rule: Check that an og:url meta tag exists with a valid URL
 */
const check = defineRule({
  id: 'social-og-url',
  name: 'Open Graph URL',
  description: 'Checks that a <meta property="og:url"> tag is written in <head> with a valid URL',
  category: 'social',
  weight: 1,
  run: async (context: AuditContext) => {
    // Only tags written in <head> count: share previews do not read <body>
    const $ = headTags$(context);
    const tag = findOgTag($, 'og:url');

    if (!tag) {
      // A page with no Open Graph tags at all is social-og-title's finding
      if (!hasOpenGraphTags($)) {
        return notMeasured('social-og-url', NO_OPEN_GRAPH_TAGS, { found: false }, 'not-applicable');
      }
      return fail(
        'social-og-url',
        `No <meta property="og:url"> tag found in <head>${sharedInBody(context, 'og:url') ? '; one is written in <body>, where share previews do not read it' : ''}`,
        { found: false }
      );
    }

    const content = tag.content;

    if (!content) {
      return fail(
        'social-og-url',
        'Open Graph URL tag exists but has no content',
        { found: true, empty: true }
      );
    }

    if (!isValidUrl(content)) {
      return warn(
        'social-og-url',
        `Open Graph URL is not a valid absolute URL: "${content}"`,
        { ogUrl: content, isValidUrl: false }
      );
    }

    if (tag.attribute === 'name') {
      return warn(
        'social-og-url',
        nameAttributeMessage('Open Graph URL', 'og:url'),
        { found: true, ogUrl: content, isValidUrl: true, attribute: 'name' }
      );
    }

    return pass(
      'social-og-url',
      'Open Graph URL tag is present with a valid URL',
      { found: true, ogUrl: content, isValidUrl: true }
    );
  },
});

/** A note when the tag is written after something that closed <head> early */
export const ogUrlRule = withHeadBreakNote(check, isShareTag('og:url'), 'og:url tag');
