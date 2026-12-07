import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { baseUrlOf } from '../../crawler/url-filter.js';

/**
 * Patterns that suggest user-generated content
 */
const UGC_PATTERNS = [
  '/comment',
  '/comments',
  '/forum',
  '/forums',
  '/discussion',
  '/user',
  '/users',
  '/profile',
  '/profiles',
  '/review',
  '/reviews',
];

/**
 * The rel tokens written on each link, keyed by the resolved URL the link
 * list uses. A URL linked twice gets the tokens of both anchors.
 */
function relTokensByHref(context: AuditContext): Map<string, Set<string>> {
  const tokens = new Map<string, Set<string>>();
  context.$('a[href][rel]').each((_, el) => {
    const node = context.$(el);
    let href: string;
    try {
      href = new URL(node.attr('href')!.trim(), baseUrlOf(context)).href;
    } catch {
      return;
    }
    const set = tokens.get(href) ?? new Set<string>();
    for (const token of (node.attr('rel') ?? '').toLowerCase().split(/\s+/)) if (token) set.add(token);
    tokens.set(href, set);
  });
  return tokens;
}

/**
 * Rule: Check nofollow used appropriately (external links, user-generated content)
 *
 * Google asks for `rel="sponsored"` on paid links and `rel="ugc"` on links
 * written by users; `nofollow` is accepted for both but is the generic hint
 * (Google Search Central, "Qualify your outbound links to Google"). A link
 * carrying any of the three is therefore marked correctly.
 */
export const nofollowAppropriateRule = defineRule({
  id: 'links-nofollow-appropriate',
  name: 'Nofollow Used Appropriately',
  description: 'Checks that nofollow is used appropriately on external links and user-generated content',
  category: 'links',
  weight: 1,
  run: async (context: AuditContext) => {
    const { links } = context;
    const issues: Array<{ href: string; text: string; issue: string }> = [];
    const relByHref = relTokensByHref(context);

    for (const link of links) {
      const rel = relByHref.get(link.href);
      const qualified = link.isNoFollow || rel?.has('sponsored') === true || rel?.has('ugc') === true;

      // Check for external links without nofollow, sponsored or ugc that might be suspicious
      if (!link.isInternal && !qualified) {
        // Check if link text contains suspicious patterns (ads, sponsored)
        const text = link.text.toLowerCase();
        if (
          text.includes('sponsor') ||
          text.includes('advertis') ||
          text.includes('partner') ||
          text.includes('paid')
        ) {
          issues.push({
            href: link.href,
            text: link.text,
            issue: 'Potentially sponsored external link without rel="sponsored" or nofollow',
          });
        }
      }

      // Check for internal links with nofollow (usually unnecessary)
      if (link.isInternal && link.isNoFollow) {
        // A link marked ugc says it is user content; otherwise guess from the URL
        const isLikelyUgc =
          rel?.has('ugc') === true || UGC_PATTERNS.some((pattern) => link.href.toLowerCase().includes(pattern));

        if (!isLikelyUgc) {
          issues.push({
            href: link.href,
            text: link.text,
            issue: 'Internal link with nofollow (may block PageRank flow)',
          });
        }
      }
    }

    if (issues.length > 0) {
      return warn(
        'links-nofollow-appropriate',
        `Found ${issues.length} link(s) with potentially inappropriate nofollow usage`,
        {
          issueCount: issues.length,
          issues: issues.slice(0, 10), // Limit to first 10
          suggestion:
            'Mark paid links rel="sponsored" and user-written links rel="ugc" (nofollow also works); avoid nofollow on internal navigation links',
        }
      );
    }

    return pass(
      'links-nofollow-appropriate',
      'Nofollow attributes appear to be used appropriately',
      {
        totalLinks: links.length,
        externalNofollow: links.filter((l) => !l.isInternal && l.isNoFollow).length,
        internalNofollow: links.filter((l) => l.isInternal && l.isNoFollow).length,
      }
    );
  },
});
