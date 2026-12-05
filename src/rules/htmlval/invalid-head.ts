import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { headLayout, isCanonicalTag, isHreflangTag, isRobotsTag, type HeadTag } from './head-source.js';

/**
 * Rule: Check for content in <head> that closes it early
 *
 * Only eight elements belong in <head>: title, meta, script, style, link,
 * base, noscript and template (WHATWG HTML, "in head" insertion mode). Any
 * other element, or any text that is not whitespace, makes the browser close
 * the head right there, and every tag written after it, up to </head>, is
 * parsed as part of <body>. Google stops reading the head at the same point
 * (Google Search Central, "Use valid HTML elements in the <head>"), so a
 * canonical, robots or hreflang tag written after the break may be ignored.
 *
 * The check reads the source, not the parsed tree, which has already moved
 * the late tags. `<noscript>` content in the head is text to the parser and
 * does not close it (htmlval-noscript-in-head judges what is inside).
 *
 * This rule carries the penalty for the break. The canonical, robots, hreflang
 * and Open Graph rules only add a note when their tag comes after it.
 */

/** Tags that may be ignored once they land in <body>, named for the message */
const INDEXING_TAGS: Array<[string, (tag: HeadTag) => boolean]> = [
  ['canonical', isCanonicalTag],
  ['robots', isRobotsTag],
  ['hreflang', isHreflangTag],
];

export const invalidHeadRule = defineRule({
  id: 'htmlval-invalid-head',
  name: 'Valid Head Elements',
  description:
    'Checks that <head> holds only its eight allowed elements, and that nothing closes it before a canonical, robots or hreflang tag',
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
    const misplaced = INDEXING_TAGS.filter(([, matches]) => late.some(matches)).map(([label]) => label);
    const details = {
      closedBy: headBreak.closedBy,
      line: headBreak.line,
      invalidElements: layout.strayElements,
      count: layout.strayElements.length,
      tagsAfterBreak: late.length,
      misplaced,
    };

    if (misplaced.length > 0) {
      return fail(
        'htmlval-invalid-head',
        `<head> is closed early by ${headBreak.closedBy} (line ${headBreak.line}), so the ${misplaced.join(', ')} tag(s) written after it are read as part of <body> and may be ignored`,
        {
          ...details,
          recommendation: `Move ${headBreak.closedBy} out of <head>, or move the ${misplaced.join(', ')} tag(s) above it.`,
        }
      );
    }

    return warn(
      'htmlval-invalid-head',
      `<head> contains content that belongs in <body>: ${headBreak.closedBy} (line ${headBreak.line}) closes it early`,
      {
        ...details,
        recommendation: `Move ${headBreak.closedBy} into <body>; only title, meta, script, style, link, base, noscript and template belong in <head>.`,
      }
    );
  },
});
