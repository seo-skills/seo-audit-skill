import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import type { Cheerio, CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';

interface GenericLink {
  /** Link text */
  text: string;
  /** Link href */
  href: string;
  /** Why it's problematic */
  issue: string;
}

/**
 * Generic/vague link text patterns that don't describe the destination
 */
const GENERIC_PATTERNS = [
  /^click\s*here$/i,
  /^here$/i,
  /^read\s*more$/i,
  /^more$/i,
  /^learn\s*more$/i,
  /^see\s*more$/i,
  /^view\s*more$/i,
  /^details$/i,
  /^link$/i,
  /^this$/i,
  /^this\s*link$/i,
  /^go$/i,
  /^continue$/i,
  /^info$/i,
  /^information$/i,
  /^download$/i,
  /^pdf$/i,
];

/**
 * Links that are too short to be descriptive
 */
const MIN_LINK_LENGTH = 2;

/**
 * Rule: Link Text
 *
 * Checks that link wording tells the reader where the link goes, even read on its own.
 * Screen reader users often navigate by links alone, so link text
 * should describe the destination.
 *
 * Problematic patterns:
 * - "Click here", "Read more", "Learn more" without context
 * - URLs as link text
 *
 * The same text on links to different pages is a11y-identical-links-purpose's
 * finding, and a link without any name is a11y-aria-labels'.
 */
export const linkTextRule = defineRule({
  id: 'a11y-link-text',
  name: 'Link Text',
  description: 'Checks that link wording tells the reader where the link goes',
  category: 'a11y',
  weight: 8,
  // links-anchor-text scores the same generic words
  advisory: true,
  run: (context: AuditContext) => {
    const { $ } = context;

    const genericLinks: GenericLink[] = [];
    let totalLinks = 0;

    $('a[href]').each((_, el) => {
      const $el = $(el);
      const href = $el.attr('href') || '';
      const text = getAccessibleText($, $el).toLowerCase().trim();

      // Skip anchor links and javascript
      if (href.startsWith('#') || href.startsWith('javascript:')) {
        return;
      }

      totalLinks++;

      // A link with no name at all is a11y-aria-labels' finding, and a page
      // number ("2") or "X" for the network is as short as it should be
      if (text.length < MIN_LINK_LENGTH) {
        return;
      }

      // Check for generic patterns
      for (const pattern of GENERIC_PATTERNS) {
        if (pattern.test(text)) {
          // Check for aria-label that provides context
          const ariaLabel = $el.attr('aria-label')?.trim();
          if (!ariaLabel) {
            genericLinks.push({
              text,
              href: href.slice(0, 50),
              issue: 'Generic link text - not descriptive',
            });
          }
          break;
        }
      }

      // Check for URL as link text
      if (/^https?:\/\//i.test(text) || /^www\./i.test(text)) {
        genericLinks.push({
          text: text.slice(0, 40),
          href: href.slice(0, 50),
          issue: 'URL used as link text',
        });
      }

    });

    if (genericLinks.length === 0) {
      return pass('a11y-link-text', 'All links have descriptive text', {
        totalLinks,
      });
    }

    const issues: string[] = [];

    for (const link of genericLinks.slice(0, 5)) {
      issues.push(`"${link.text}" - ${link.issue}`);
    }

    const totalIssues = genericLinks.length;

    if (totalIssues > 3) {
      return fail(
        'a11y-link-text',
        `Found ${totalIssues} link text accessibility issue(s)`,
        {
          genericLinks: genericLinks.slice(0, 10),
          totalLinks,
          issues,
        }
      );
    }

    return warn(
      'a11y-link-text',
      `Found ${totalIssues} link text accessibility issue(s)`,
      {
        genericLinks,
        totalLinks,
        issues,
      }
    );
  },
});

/**
 * Get accessible text for a link, including aria-label and image alts
 */
function getAccessibleText(
  $: CheerioAPI,
  $el: Cheerio<Element>
): string {
  // aria-label takes precedence
  const ariaLabel = $el.attr('aria-label');
  if (ariaLabel) {
    return ariaLabel;
  }

  // aria-labelledby
  const labelledBy = $el.attr('aria-labelledby');
  if (labelledBy) {
    const labelText = $(`#${labelledBy}`).text();
    if (labelText) {
      return labelText;
    }
  }

  // Text content
  let text = $el.text().trim();

  // If no text, check for image alt
  if (!text) {
    const imgAlt = $el.find('img').first().attr('alt');
    if (imgAlt) {
      text = imgAlt;
    }
  }

  // Check for SVG title
  if (!text) {
    const svgTitle = $el.find('svg title').first().text();
    if (svgTitle) {
      text = svgTitle;
    }
  }

  return text;
}
