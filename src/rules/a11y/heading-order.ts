import type { AuditContext } from '../../types.js';
import { headingText } from '../content/utils/heading-text.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { withStreamedParts } from '../../pages/streamed.js';
import { headingLevel, hiddenByClass } from './visible-text.js';
import { counted } from '../count.js';

interface HeadingSkip {
  /** Previous heading level */
  from: number;
  /** Current heading level (skipped to) */
  to: number;
  /** Text content of the heading that skipped */
  text: string;
  /** Position in document */
  position: number;
}

/**
 * Rule: Heading Order
 *
 * Checks that heading levels don't skip (e.g., H1 → H3).
 * Proper heading hierarchy is essential for:
 * - Screen reader navigation
 * - Document outline
 * - SEO
 *
 * Valid: H1 → H2 → H3 → H2 → H3
 * Invalid: H1 → H3 (skipped H2)
 *
 * The first heading may be any level: a menu or a banner often comes before
 * the H1, and a missing H1 is core-h1-present's finding. Headings a screen
 * reader does not meet (`headingLevel`) take no place in the order.
 */
export const headingOrderRule = defineRule({
  id: 'a11y-heading-order',
  name: 'Heading Order',
  description: 'Checks that heading levels do not skip',
  category: 'a11y',
  weight: 8,
  run: (context: AuditContext) => {
    const $ = withStreamedParts(context.$);

    const headings: Array<{ level: number; text: string }> = [];
    const skips: HeadingSkip[] = [];

    // Collect all headings in document order
    $('h1, h2, h3, h4, h5, h6, [role="heading"]').each((_, el) => {
      const level = headingLevel($, el);
      // Nor does a reader meet the heading of a closed dialog: `<div class="modal hidden">`
      if (level === null || hiddenByClass($, el)) return;
      const text = headingText($, el).slice(0, 50);

      headings.push({ level, text });
    });

    // A page without headings is core-h1-present's finding
    if (headings.length === 0) {
      return pass('a11y-heading-order', 'No headings on the page, so no level is skipped', { totalHeadings: 0 });
    }

    // Check for skipped levels
    let previousLevel = 0;

    for (let i = 0; i < headings.length; i++) {
      const { level, text } = headings[i];

      // First heading can be any level (commonly H1)
      if (previousLevel === 0) {
        previousLevel = level;
        continue;
      }

      // Going deeper: should only increase by 1
      if (level > previousLevel && level - previousLevel > 1) {
        skips.push({
          from: previousLevel,
          to: level,
          text,
          position: i + 1,
        });
      }

      previousLevel = level;
    }

    if (skips.length === 0) {
      return pass('a11y-heading-order', 'Heading hierarchy is correct', {
        totalHeadings: headings.length,
        levels: [...new Set(headings.map((h) => `H${h.level}`))].join(', '),
      });
    }

    const issues: string[] = [];

    for (const skip of skips) {
      issues.push(`H${skip.from} → H${skip.to} (skipped H${skip.from + 1}): "${skip.text}"`);
    }

    if (skips.length > 3) {
      return fail('a11y-heading-order', `Found ${counted(issues.length, 'heading hierarchy issue')}`, {
        issues: issues.slice(0, 10),
        totalHeadings: headings.length,
        skips: skips.slice(0, 5),
      });
    }

    return warn('a11y-heading-order', `Found ${counted(issues.length, 'heading hierarchy issue')}`, {
      issues,
      totalHeadings: headings.length,
      skips,
    });
  },
});
