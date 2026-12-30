import type { AuditContext } from '../../types.js';
import { countedUnder, defineRule, pass, warn } from '../define-rule.js';
import { hasName } from '../a11y/button-name.js';
import { genericTextFits, isGenericAnchorText, isGenericLinkText } from '../generic-link-text.js';
import { isInvisibleOnly, linkName, shownText, visibleText } from '../a11y/visible-text.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { counted, every } from '../count.js';
import { withStreamedParts } from '../../pages/streamed.js';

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
    if (visibleText(shownText(context.$, el))) return;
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

/**
 * Links that nothing names: their only content is an image without alt, or
 * text that draws nothing, such as a zero-width space
 */
function namelessLinks(context: AuditContext): Map<string, string> {
  const $ = withStreamedParts(context.$);
  const issues = new Map<string, string>();
  $('a[href]').each((_, el) => {
    const link = $(el);
    const invisible = isInvisibleOnly(shownText($, el));
    if (!invisible && link.find('img').length === 0) return;
    if (hasName($, el) || link.closest('[aria-hidden="true"], [hidden]').length > 0) return;
    try {
      const href = new URL(link.attr('href')!.trim(), baseUrlOf(context)).href;
      issues.set(href, invisible ? 'Link holds only invisible characters' : 'Image link without alt text');
    } catch {
      // An unparseable href is not in the link list either
    }
  });
  return issues;
}

/**
 * The generic words that are a heading here, each heading holding a link to
 * itself: `<h2 id="more-information"><a href="#more-information">More
 * information</a></h2>`. Such a link leads nowhere else, so it has no page to
 * describe. A word another link of the page uses too is left out.
 */
function headingPermalinks(context: AuditContext): Set<string> {
  const { $ } = context;
  const own = new Map<string, boolean>();
  $('a[href]').each((_, el) => {
    const link = $(el);
    const text = visibleText(link.text()).toLowerCase();
    if (!text || !isGenericAnchorText(text)) return;
    const href = link.attr('href')!.trim();
    const heading = link.closest('h1, h2, h3, h4, h5, h6');
    const itself =
      href.length > 1 &&
      href.startsWith('#') &&
      heading.length > 0 &&
      [link, heading, ...heading.parents().toArray().map((up) => $(up)), ...heading.find('[id]').toArray().map((in_) => $(in_))].some(
        (at) => at.attr('id') === href.slice(1)
      );
    own.set(text, itself && own.get(text) !== false);
  });
  return new Set([...own].filter(([, itself]) => itself).map(([text]) => text));
}

/**
 * Rule: Check anchor text is descriptive (warn if "click here", "read more")
 *
 * A link around an image takes the image's alt text as its text. "Page" to
 * `/components/page` is the name of what it leads to, not a generic word.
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
    const nameless = namelessLinks(context);
    const permalinks = headingPermalinks(context);
    let empty = 0;

    for (const link of links) {
      const text = (visibleText(link.text) || altByHref.get(link.href) || '').toLowerCase();

      // Search engines read an image link's alt as its anchor. Any other link
      // with no name is a11y-aria-labels' finding alone
      if (!text) {
        const issue = nameless.get(link.href);
        if (issue) issues.push({ href: link.href, text: link.text, issue });
        else empty++;
        continue;
      }

      // Check for non-descriptive patterns
      if (isGenericAnchorText(text) && !permalinks.has(text) && !genericTextFits(context, text, link.href)) {
        issues.push({
          href: link.href,
          text: link.text,
          issue: 'Non-descriptive anchor text',
        });
      }
    }

    // The same links, by the same words, are charged to accessibility already: a
    // link nothing names, and one whose whole name is "here"
    const unlabelled = new Set(
      context
        .$('a[href]')
        .toArray()
        .map((el) => linkName(context.$, el).toLowerCase())
    );
    const scoredBy = (issue: (typeof issues)[number]): string | null => {
      if (issue.issue !== 'Non-descriptive anchor text') return 'a11y-aria-labels';
      const text = (visibleText(issue.text) || altByHref.get(issue.href) || '').toLowerCase();
      return isGenericLinkText(text) && unlabelled.has(text) ? 'a11y-link-text' : null;
    };
    const others = new Set(issues.map(scoredBy));
    if (issues.length > 0 && !others.has(null)) {
      return countedUnder(
        'links-anchor-text',
        [...others].join(' and '),
        `Found ${counted(issues.length, 'link')} with non-descriptive anchor text`,
        { issueCount: issues.length, totalLinks: links.length, issues: issues.slice(0, 10) }
      );
    }

    if (issues.length > 0) {
      const percentage = ((issues.length / links.length) * 100).toFixed(1);

      return warn(
        'links-anchor-text',
        `Found ${counted(issues.length, 'link')} with non-descriptive anchor text (${percentage}% of all links)`,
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
      empty === 0
        ? `${every(links.length, 'link')} ${links.length === 1 ? 'has' : 'have'} descriptive anchor text`
        : `No link has generic anchor text; ${empty} of ${links.length} ${empty === 1 ? 'has' : 'have'} no text at all, which a11y-aria-labels judges`,
      { totalLinks: links.length, ...(empty > 0 && { linksWithoutText: empty }) }
    );
  },
});
