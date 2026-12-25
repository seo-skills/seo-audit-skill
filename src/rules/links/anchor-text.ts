import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { hasName } from '../a11y/button-name.js';
import { baseUrlOf } from '../../crawler/url-filter.js';

/**
 * Non-descriptive anchor text patterns to flag.
 *
 * Exported for `inbound-anchor-text.ts`, which applies the same list to
 * incoming followed links.
 */
export const NON_DESCRIPTIVE_PATTERNS = [
  'click here',
  'click',
  'here',
  'read more',
  'more',
  'learn more',
  'info',
  'link',
  'this',
  'page',
  'website',
  'site',
  'go',
  'continue',
  'details',
];

/**
 * The alt text of images inside links that have no text of their own, keyed
 * by the resolved URL the link list uses. An image link's alt is its text:
 * it is what a screen reader announces and what search engines read as the
 * anchor (Google Search Central, "Link best practices": for images as links,
 * the alt attribute serves as the anchor text).
 */
function imageAltByHref(context: AuditContext): Map<string, string> {
  const alts = new Map<string, string>();
  context.$('a[href]').each((_, el) => {
    const anchor = context.$(el);
    if (anchor.text().trim()) return;
    const alt = anchor
      .find('img[alt]')
      .map((_i, img) => context.$(img).attr('alt')?.trim() ?? '')
      .get()
      .filter(Boolean)
      .join(' ');
    if (!alt) return;
    try {
      const href = new URL(anchor.attr('href')!.trim(), baseUrlOf(context)).href;
      if (!alts.has(href)) alts.set(href, alt);
    } catch {
      // An unparseable href is not in the link list either
    }
  });
  return alts;
}

/** Links whose only content is an image, and that no alt, label or title names */
function namelessImageLinks(context: AuditContext): Set<string> {
  const hrefs = new Set<string>();
  context.$('a[href]:has(img)').each((_, el) => {
    if (hasName(context.$, el) || context.$(el).closest('[aria-hidden="true"], [hidden]').length > 0) return;
    try {
      hrefs.add(new URL(context.$(el).attr('href')!.trim(), baseUrlOf(context)).href);
    } catch {
      // An unparseable href is not in the link list either
    }
  });
  return hrefs;
}

/**
 * Rule: Check anchor text is descriptive (warn if "click here", "read more")
 *
 * A link around an image takes the image's alt text as its text.
 */
export const anchorTextRule = defineRule({
  id: 'links-anchor-text',
  name: 'Descriptive Anchor Text',
  description: 'Checks that link anchor text is descriptive and not generic like "click here" or "read more"',
  category: 'links',
  weight: 1,
  run: async (context: AuditContext) => {
    const { links } = context;
    const issues: Array<{ href: string; text: string; issue: string }> = [];
    const altByHref = imageAltByHref(context);
    const nameless = namelessImageLinks(context);

    for (const link of links) {
      const text = (link.text.trim() || altByHref.get(link.href) || '').toLowerCase();

      // Search engines read an image link's alt as its anchor. Any other link
      // with no name is a11y-aria-labels' finding alone
      if (!text) {
        if (nameless.has(link.href)) {
          issues.push({ href: link.href, text: link.text, issue: 'Image link without alt text' });
        }
        continue;
      }

      // Check for non-descriptive patterns
      const isNonDescriptive = NON_DESCRIPTIVE_PATTERNS.some(
        (pattern) => text === pattern || text === pattern + '...'
      );

      if (isNonDescriptive) {
        issues.push({
          href: link.href,
          text: link.text,
          issue: 'Non-descriptive anchor text',
        });
      }
    }

    if (issues.length > 0) {
      const percentage = ((issues.length / links.length) * 100).toFixed(1);

      return warn(
        'links-anchor-text',
        `Found ${issues.length} link(s) with non-descriptive anchor text (${percentage}% of all links)`,
        {
          issueCount: issues.length,
          totalLinks: links.length,
          issues: issues.slice(0, 10), // Limit to first 10
          suggestion: 'Use descriptive anchor text that tells users and search engines what the linked page is about',
        }
      );
    }

    return pass(
      'links-anchor-text',
      `All ${links.length} link(s) have descriptive anchor text`,
      { totalLinks: links.length }
    );
  },
});
