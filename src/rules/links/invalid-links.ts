import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { mistypedHttpScheme } from '../../crawler/mistyped-scheme.js';
import { counted } from '../count.js';

/** A text as a reader compares it: the pilcrow a documentation tool adds to a heading left out */
const plainText = (text: string): string => text.replace(/[¶#\s]+/g, ' ').trim().toLowerCase();

/**
 * Rule: Check for invalid links
 *
 * Empty hrefs, javascript: pseudo-URLs and malformed URLs that can't be
 * parsed, among them `ttps://`: http(s) misspelt. `href="#"` is a valid address, the top of the page; a link that has it
 * leads to no other page, so it is reported in those words. A `#` link whose
 * text is the page's own H1 says "you are here", as the last step of a
 * breadcrumb or the first line of a table of contents does, and is right. So
 * is the one `#` in a list of links to sections of the page ("Overview").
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
    const named = context.invalidLinks.filter((link) => !(link.isButton && link.reason !== 'malformed'));
    const h1s = new Set(context.$('h1').toArray().map((el) => plainText(context.$(el).text())).filter(Boolean));
    const invalidLinks = named.filter((link) => !(link.href === '#' && (link.opensContents || h1s.has(plainText(link.text)))));
    const toItself = named.length > invalidLinks.length && { linksToThisPage: named.length - invalidLinks.length };

    if (invalidLinks.length === 0) {
      return pass(
        'links-invalid',
        'No invalid links found',
        { invalidCount: 0, ...toItself }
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
    // Among the malformed, and named for what they are: a slip of the keyboard
    const misspelt = invalidLinks.filter((link) => link.reason === 'malformed' && mistypedHttpScheme(link.href) !== null);
    if (byReason.malformed > misspelt.length) {
      issues.push(`${counted(byReason.malformed - misspelt.length, 'malformed URL')}`);
    }
    if (misspelt.length > 0) {
      issues.push(`${misspelt.length} with http(s) misspelt ("${mistypedHttpScheme(misspelt[0].href)}:")`);
    }

    return warn(
      'links-invalid',
      `${counted(invalidLinks.length, 'link leads', 'links lead')} to no page: ${issues.join(', ')}`,
      {
        invalidCount: invalidLinks.length,
        byReason,
        ...toItself,
        ...(misspelt.length > 0 && { misspeltSchemes: misspelt.length }),
        invalidLinks: invalidLinks.slice(0, 10).map((l) => ({
          href: l.href,
          reason: l.reason,
          text: l.text,
        })),
        recommendation:
          'Use a button for what a script does (javascript: and "#" links), fix malformed URLs and misspelt schemes (https://), add proper hrefs to empty links',
      }
    );
  },
});
