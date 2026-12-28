import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { counted } from '../count.js';

/**
 * Rule: Check for links with whitespace issues in href attributes
 *
 * An href of nothing but whitespace leads back to the page itself: a warning.
 * Whitespace around an address changes nothing, since the URL Standard strips it
 * before reading the address: a note about the markup, off the score.
 */
export const whitespaceHrefRule = defineRule({
  id: 'links-whitespace-href',
  name: 'No Whitespace in Hrefs',
  description: 'Checks for links with whitespace-only or leading/trailing whitespace in href attributes',
  category: 'links',
  weight: 4,
  run: (context: AuditContext) => {
    const { $ } = context;
    const whitespaceOnly: string[] = [];
    const untrimmed: Array<{ href: string; text: string }> = [];

    $('a[href]').each((_i, el) => {
      const node = $(el);
      const href = node.attr('href');
      if (href === undefined || href === null) return;

      // Check for whitespace-only hrefs
      if (/^\s+$/.test(href)) {
        whitespaceOnly.push(
          node.text().trim().slice(0, 80) || '[no text]'
        );
        return;
      }

      // Check for leading or trailing whitespace (but not empty string)
      if (href.length > 0 && href.trim() !== href) {
        untrimmed.push({
          href: href.slice(0, 100),
          text: node.text().trim().slice(0, 80) || '[no text]',
        });
      }
    });

    const totalIssues = whitespaceOnly.length + untrimmed.length;

    if (totalIssues > 0) {
      const around = `${counted(untrimmed.length, 'link')} with whitespace around the address, which browsers strip`;
      const finding = warn(
        'links-whitespace-href',
        whitespaceOnly.length === 0
          ? `Found ${around}`
          : `Found ${counted(whitespaceOnly.length, 'link')} with nothing but whitespace in the href${untrimmed.length > 0 ? `, and ${around}` : ''}`,
        {
          totalIssues,
          whitespaceOnlyCount: whitespaceOnly.length,
          untrimmedCount: untrimmed.length,
          whitespaceOnlyLinks: whitespaceOnly.slice(0, 5),
          untrimmedLinks: untrimmed.slice(0, 5),
          recommendation:
            'Trim whitespace from href attributes and replace whitespace-only hrefs with valid URLs',
        }
      );
      return whitespaceOnly.length === 0 ? { ...finding, advisory: true } : finding;
    }

    return pass(
      'links-whitespace-href',
      'All link hrefs are free of whitespace issues',
    );
  },
});
