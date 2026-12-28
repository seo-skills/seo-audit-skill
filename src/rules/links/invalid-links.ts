import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { counted } from '../count.js';

/**
 * Rule: Check for invalid links
 *
 * Empty hrefs, javascript: pseudo-URLs and malformed URLs that can't be
 * parsed. `href="#"` is a valid address, the top of the page; a link that has it
 * leads to no other page, so it is reported in those words.
 */
export const invalidLinksRule = defineRule({
  id: 'links-invalid',
  name: 'No Invalid Links',
  description: 'Checks for links that lead to no page: empty, "#", javascript: or malformed hrefs',
  category: 'links',
  weight: 1,
  run: (context: AuditContext) => {
    // `<a href="#" role="button">` says that it is a button: nobody, a crawler
    // included, is told that it leads somewhere
    const invalidLinks = context.invalidLinks.filter((link) => !(link.isButton && link.reason !== 'malformed'));

    if (invalidLinks.length === 0) {
      return pass(
        'links-invalid',
        'No invalid links found',
        { invalidCount: 0 }
      );
    }

    // Group by reason
    const byReason = invalidLinks.reduce(
      (acc, link) => {
        const reason = link.reason === 'empty' && link.href === '#' ? 'top' : link.reason;
        acc[reason] = (acc[reason] || 0) + 1;
        return acc;
      },
      {} as Record<string, number>
    );

    const issues: string[] = [];
    if (byReason.empty) {
      issues.push(`${counted(byReason.empty, 'empty href')}`);
    }
    if (byReason.top) {
      issues.push(`${byReason.top} to "#", the top of the page`);
    }
    if (byReason.javascript) {
      issues.push(`${counted(byReason.javascript, 'javascript: link')}`);
    }
    if (byReason.malformed) {
      issues.push(`${counted(byReason.malformed, 'malformed URL')}`);
    }

    return warn(
      'links-invalid',
      `${counted(invalidLinks.length, 'link leads', 'links lead')} to no page: ${issues.join(', ')}`,
      {
        invalidCount: invalidLinks.length,
        byReason,
        invalidLinks: invalidLinks.slice(0, 10).map((l) => ({
          href: l.href,
          reason: l.reason,
          text: l.text,
        })),
        recommendation:
          'Use a button for what a script does (javascript: and "#" links), fix malformed URLs, add proper hrefs to empty links',
      }
    );
  },
});
