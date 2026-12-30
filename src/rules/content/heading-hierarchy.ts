import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn, fail } from '../define-rule.js';
import { counted } from '../count.js';
import { FOR_SCREEN_READERS, headingLevel, readText } from '../a11y/visible-text.js';
import { inMainContent, writtenText } from './utils/text-extractor.js';
import { forwardsTo } from './utils/unread-page.js';

interface HeadingInfo {
  level: number;
  text: string;
  index: number;
  /** In the page's own content, not in a menu or a sidebar, and met by someone */
  own: boolean;
}

/** A heading's words in a finding */
const shortened = (text: string): string => text.substring(0, 50) + (text.length > 50 ? '...' : '');

/**
 * Rule: Check heading hierarchy (h1 before h2 before h3, no skipped levels)
 */
export const hierarchyRule = defineRule({
  id: 'content-heading-hierarchy',
  name: 'Heading Hierarchy',
  description:
    'Checks that headings follow proper hierarchy (h1 before h2 before h3) with no skipped levels',
  category: 'content',
  weight: 1,
  // a11y-heading-order scores the same skips. Heading order helps people who
  // use a screen reader; Google says it makes no difference to Search (Google
  // Search Central, "SEO Starter Guide", "Things we believe you shouldn't focus on")
  advisory: true,
  run: async (context: AuditContext) => {
    const { $ } = context;
    const headings: HeadingInfo[] = [];

    // `<h2 class="sr-only"><span aria-hidden="true">Title</span></h2>`, the anchor
    // of a table of contents: not drawn, and not read out either
    const isMetByNobody = (el: Element): boolean => $(el).is(FOR_SCREEN_READERS) && readText($, el) === '';

    // Collect all headings in document order. One its markup keeps from everyone
    // (in a closed popover or dialog, `hidden`) has no place in it, as in a11y-heading-order
    const all = $('h1, h2, h3, h4, h5, h6');
    const met = all.filter((_, el) => $(el).closest('[popover]').length === 0 && headingLevel($, el) !== null);
    (met.length > 0 ? met : all).each((index, el) => {
      const tagName = el.tagName?.toLowerCase() || '';
      const level = parseInt(tagName.replace('h', ''), 10);
      const text = writtenText($, el).replace(/\s+/g, ' ').trim();
      headings.push({ level, text, index, own: inMainContent($, el) && !isMetByNobody(el) });
    });

    const target = forwardsTo(context);
    if (target !== null) {
      return notMeasured('content-heading-hierarchy', `Not judged: the page forwards to ${target} at once`, { headingCount: headings.length }, 'not-applicable');
    }

    if (headings.length === 0) {
      return fail('content-heading-hierarchy', 'No headings found in the document', {
        headingCount: 0,
      });
    }

    const issues: string[] = [];

    // Check if the first heading is an h1. The title of a menu that stands
    // before the page in the HTML ("Categories") does not start the page
    const first = headings.find((h) => h.level === 1 || h.own) ?? headings[0];
    if (first.level !== 1) {
      issues.push(
        `Document should start with an <h1>, but starts with <h${first.level}>${first.text ? ` "${shortened(first.text)}"` : ''}`
      );
    }

    // Check for skipped levels
    for (let i = 1; i < headings.length; i++) {
      const current = headings[i];
      const previous = headings[i - 1];

      // If going deeper in hierarchy, check for skipped levels
      if (current.level > previous.level) {
        const skip = current.level - previous.level;
        if (skip > 1) {
          issues.push(
            `Skipped heading level: <h${previous.level}> followed by <h${current.level}> (missing h${previous.level + 1})`
          );
        }
      }
    }

    const headingStructure = headings.map((h) => ({
      level: h.level,
      text: shortened(h.text),
    }));

    if (issues.length > 0) {
      return warn(
        'content-heading-hierarchy',
        `Heading hierarchy issues found: ${counted(issues.length, 'problem')}`,
        {
          issues,
          headingCount: headings.length,
          structure: headingStructure,
        }
      );
    }

    return pass(
      'content-heading-hierarchy',
      'Heading hierarchy is correct',
      {
        headingCount: headings.length,
        structure: headingStructure,
      }
    );
  },
});
