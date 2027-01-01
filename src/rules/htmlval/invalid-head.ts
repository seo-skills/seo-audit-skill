import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { headLayout, isCanonicalTag, isHreflangTag, isRobotsTag, type HeadTag } from './head-source.js';
import { agree } from '../count.js';

/**
 * Rule: Check for content in <head> that closes it early
 *
 * Only eight elements belong in <head>: title, meta, script, style, link,
 * base, noscript and template (WHATWG HTML, "in head" insertion mode). Any
 * other element, or any text that is not whitespace, makes the browser close
 * the head right there, and every tag written after it, up to </head>, is
 * parsed as part of <body>. Google stops reading the head at the same point
 * (Google Search Central, "Use valid HTML elements in the <head>").
 *
 * A canonical or hreflang tag written after the break fails: Google reads
 * both only in the head (Google Search Central, "How to specify a canonical
 * URL" and "Tell Google about localized versions of your page"). A robots
 * meta tag after the break only warns, because Google reads those anywhere:
 * "Google Search doesn't enforce placement of meta robots in the HTML head
 * and will respect robots meta tags in the body section of an HTML document
 * as well" (https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag).
 *
 * The check reads the source, not the parsed tree, which has already moved
 * the late tags. `<noscript>` content in the head is text to the parser and
 * does not close it (htmlval-noscript-in-head judges what is inside).
 *
 * This rule carries the penalty for the break. The canonical, robots, hreflang
 * and Open Graph rules only add a note when their tag comes after it.
 */

/** Tags that are ignored once they land in <body>, named for the message */
const HEAD_ONLY_TAGS: Array<[string, (tag: HeadTag) => boolean]> = [
  ['canonical', isCanonicalTag],
  ['hreflang', isHreflangTag],
];

export const invalidHeadRule = defineRule({
  id: 'htmlval-invalid-head',
  name: 'Valid Head Elements',
  description:
    'Checks that <head> holds only its eight allowed elements, and that nothing closes it before a canonical or hreflang tag',
  category: 'htmlval',
  weight: 10,
  run: async (context: AuditContext) => {
    const layout = headLayout(context);

    if (!layout.written) {
      return pass('htmlval-invalid-head', 'No <head> element found to validate');
    }

    const headBreak = layout.headBreak;
    if (!headBreak) {
      return pass('htmlval-invalid-head', '<head> contains only valid metadata elements');
    }

    const late = layout.tags.filter((tag) => tag.start > headBreak.offset);
    const misplaced = HEAD_ONLY_TAGS.filter(([, matches]) => late.some(matches)).map(([label]) => label);
    const robotsAfterBreak = late.some(isRobotsTag);
    const details = {
      closedBy: headBreak.closedBy,
      line: headBreak.line,
      invalidElements: layout.strayElements,
      count: layout.strayElements.length,
      tagsAfterBreak: late.length,
      misplaced,
      ...(robotsAfterBreak && {
        robotsAfterBreak: 'A robots meta tag is written after the break; Google reads robots meta tags in <body> too, so it still applies',
      }),
    };

    if (misplaced.length > 0) {
      return fail(
        'htmlval-invalid-head',
        `<head> is closed early by ${headBreak.closedBy} (line ${headBreak.line}), so the ${misplaced.join(', ')} ${agree(misplaced.length, 'tag', 'tags')} written after it ${agree(misplaced.length, 'is', 'are')} read as part of <body> and may be ignored`,
        {
          ...details,
          recommendation: `Move what closes <head> early into <body>, or move the ${misplaced.join(', ')} ${agree(misplaced.length, 'tag', 'tags')} above it: Google reads ${agree(misplaced.length, 'it', 'them')} only in <head>.`,
        }
      );
    }

    return warn(
      'htmlval-invalid-head',
      `<head> contains content that belongs in <body>: ${headBreak.closedBy} (line ${headBreak.line}) closes it early`,
      {
        ...details,
        recommendation: 'Move what closes <head> early into <body>; only title, meta, script, style, link, base, noscript and template belong in <head>. Keep the canonical and hreflang tags above anything else.',
      }
    );
  },
});
