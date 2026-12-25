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
 * Rule: Check that an og:image meta tag exists with a valid URL
 */
const check = defineRule({
  id: 'social-og-image',
  name: 'Open Graph Image',
  description: 'Checks that a <meta property="og:image"> tag is written in <head> with a valid URL',
  category: 'social',
  weight: 1,
  run: async (context: AuditContext) => {
    // Only tags written in <head> count: share previews do not read <body>
    const $ = headTags$(context);
    const tag = findOgTag($, 'og:image');

    if (!tag) {
      // A page with no Open Graph tags at all is social-og-title's finding
      if (!hasOpenGraphTags($)) {
        return notMeasured('social-og-image', NO_OPEN_GRAPH_TAGS, { found: false }, 'not-applicable');
      }
      return fail(
        'social-og-image',
        `No <meta property="og:image"> tag found in <head>${sharedInBody(context, 'og:image') ? '; one is written in <body>, where share previews do not read it' : ''}`,
        { found: false }
      );
    }

    const content = tag.content;

    if (!content) {
      return fail(
        'social-og-image',
        'Open Graph image tag exists but has no content',
        { found: true, empty: true }
      );
    }

    if (!isValidUrl(content)) {
      return warn(
        'social-og-image',
        `Open Graph image URL is not a valid absolute URL: "${content}"`,
        { ogImage: content, isValidUrl: false }
      );
    }

    if (tag.attribute === 'name') {
      return warn(
        'social-og-image',
        nameAttributeMessage('Open Graph image', 'og:image'),
        { found: true, ogImage: content, isValidUrl: true, attribute: 'name' }
      );
    }

    return pass(
      'social-og-image',
      'Open Graph image tag is present with a valid URL',
      { found: true, ogImage: content, isValidUrl: true }
    );
  },
});

/** A note when the tag is written after something that closed <head> early */
export const ogImageRule = withHeadBreakNote(check, isShareTag('og:image'), 'og:image tag');
