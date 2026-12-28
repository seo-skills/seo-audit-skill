import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';

/**
 * A copyright marker followed by a year, or by a range whose end year counts.
 * The owner may stand between them: "© Inter IKEA Systems B.V 1999-2026".
 */
const COPYRIGHT = /(?:©|\(c\)|copyright)([^©\d]{0,60}?)(?<!\d)((?:19|20)\d{2})(?!\d)(?:\s*[-–—]\s*(\d{4}))?/gi;
/** "© Acme. Since 1985": the year the company began */
const BEGAN = /\b(?:since|est|established|founded|seit|gegründet|depuis|desde|dal|sinds)\b/i;

/**
 * Rule: Stale footer copyright year
 *
 * An old year in the footer is a cheap signal the site has not been touched.
 * Body copy that mentions a year is left alone; only footer and
 * role=contentinfo are read.
 */
export const staleCopyrightRule = defineRule({
  id: 'content-stale-copyright',
  name: 'Stale Copyright Year',
  description: 'Warns when the copyright year in the footer has not been updated',
  category: 'content',
  weight: 2,
  run: (context: AuditContext) => {
    const currentYear = new Date(context.now ?? Date.now()).getFullYear();
    const footer = context.$('footer, [role="contentinfo"]').text();
    const years: number[] = [];

    for (const match of footer.matchAll(COPYRIGHT)) {
      if (BEGAN.test(match[1])) continue;
      years.push(Number(match[3] ?? match[2]));
    }

    if (years.length === 0) {
      return pass('content-stale-copyright', 'No footer copyright year to compare', {
        currentYear,
        years: [],
      });
    }

    const stale = years.filter((year) => year < currentYear);
    if (stale.length === 0) {
      return pass('content-stale-copyright', `Footer copyright year is current (${currentYear})`, {
        currentYear,
        years,
      });
    }

    return warn(
      'content-stale-copyright',
      `Footer copyright year ${stale.join(', ')} is behind ${currentYear}`,
      {
        currentYear,
        years,
        recommendation: `Update the footer copyright to ${currentYear}.`,
      }
    );
  },
});
