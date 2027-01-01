import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { counted } from '../count.js';

/** The href as a browser reads it: only U+0000 to U+0020 are stripped (URL Standard) */
const stripped = (href: string): string => {
  let from = 0;
  let to = href.length;
  while (from < to && href.charCodeAt(from) <= 0x20) from++;
  while (to > from && href.charCodeAt(to - 1) <= 0x20) to--;
  return href.slice(from, to);
};

/** Whether what is left is no address: markup, or words with spaces between them and nothing of a path or a scheme */
const isNoAddress = (href: string): boolean => /[<>]/.test(href) || (/\s/.test(href) && !/[/#?.:]/.test(href)) || /^https?:\/\/[^/?#]*\s/i.test(href);

/**
 * Rule: Check for links with whitespace issues in href attributes
 *
 * An href of nothing but whitespace leads back to the page itself: a warning.
 * Whitespace around an address changes nothing, since the URL Standard strips it
 * before reading the address: a note about the markup, off the score. It strips
 * only the ASCII ones. A no-break space stays, and becomes part of the address:
 * that link is broken.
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
    const kept: Array<{ href: string; text: string }> = [];
    // A space the browser keeps breaks the link, whatever else is wrong with it
    let broken = 0;
    const noAddress: Array<{ href: string; text: string }> = [];

    $('a[href]').each((_i, el) => {
      const node = $(el);
      const href = node.attr('href');
      if (href === undefined || href === null) return;

      // Check for whitespace-only hrefs
      if (href !== '' && stripped(href) === '') {
        whitespaceOnly.push(
          node.text().trim().slice(0, 80) || '[no text]'
        );
        return;
      }

      // Check for leading or trailing whitespace (but not empty string)
      if (href.length > 0 && href.trim() !== href) {
        const address = stripped(href);
        if (address.trim() !== address) broken++;
        const list = isNoAddress(address.trim()) ? noAddress : address.trim() !== address ? kept : untrimmed;
        list.push({ href: href.slice(0, 100), text: node.text().trim().slice(0, 80) || '[no text]' });
      }
    });

    const totalIssues = whitespaceOnly.length + untrimmed.length + kept.length + noAddress.length;

    if (totalIssues > 0) {
      const parts = [
        ...(whitespaceOnly.length > 0 ? [`${counted(whitespaceOnly.length, 'link')} with nothing but whitespace in the href`] : []),
        ...(noAddress.length > 0 ? [`${counted(noAddress.length, 'link')} with text or markup where the address belongs`] : []),
        ...(kept.length > 0 ? [`${counted(kept.length, 'link')} with a no-break space around the address, which browsers keep as part of it`] : []),
        ...(untrimmed.length > 0 ? [`${counted(untrimmed.length, 'link')} with whitespace around the address, which browsers strip`] : []),
      ];
      const finding = warn('links-whitespace-href', `Found ${parts.join(', and ')}`, {
        totalIssues,
        whitespaceOnlyCount: whitespaceOnly.length,
        untrimmedCount: untrimmed.length,
        ...(kept.length > 0 && { keptWhitespaceCount: kept.length, keptWhitespaceLinks: kept.slice(0, 5) }),
        ...(noAddress.length > 0 && { noAddressCount: noAddress.length, noAddressLinks: noAddress.slice(0, 5) }),
        whitespaceOnlyLinks: whitespaceOnly.slice(0, 5),
        untrimmedLinks: untrimmed.slice(0, 5),
        recommendation: 'Trim whitespace from href attributes, and put a valid URL where there is none',
      });
      return whitespaceOnly.length + broken === 0 ? { ...finding, advisory: true } : finding;
    }

    return pass(
      'links-whitespace-href',
      'All link hrefs are free of whitespace issues',
    );
  },
});
