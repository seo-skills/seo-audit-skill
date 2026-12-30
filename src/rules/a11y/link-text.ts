import type { AuditContext } from '../../types.js';
import { withStreamedParts } from '../../pages/streamed.js';
import { countedUnder, defineRule, pass, warn, fail } from '../define-rule.js';
import { genericTextFits, isGenericLinkText } from '../generic-link-text.js';
import { isOffPage, hiddenByClass, isInvisibleOnly, linkName, shownText, waitsToOpen } from './visible-text.js';
import { agree, counted } from '../count.js';

interface GenericLink {
  /** Link text */
  text: string;
  /** Link href */
  href: string;
  /** Why it's problematic */
  issue: string;
}

const INVISIBLE_ONLY = 'Link holds only invisible characters';

/** Whether a link leads to the listing of a tag called what it says: "pdf" on `/tag/pdf/`, which is the name of what is there */
function isTagName(href: string, text: string): boolean {
  const [, tag] = /\/(?:tag|tags|etiket|etiketler|topic|topics|konu)\/([^/?#]+)\/?(?:[?#]|$)/i.exec(href) ?? [];
  return tag?.toLowerCase().replace(/[-_+]/g, ' ') === text.toLowerCase();
}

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
 * - "Click here", "Read more", "Devamını oku", "Weiterlesen" without context
 *   (`generic-link-text.ts` holds the list, shared with the anchor text rules)
 * - URLs as link text
 * - Text made only of invisible characters, such as a zero-width space
 *
 * A label is judged as the text is: `aria-label="Read more"` says no more.
 * A generic word that fits its link is left alone (`genericTextFits`): the name
 * of the page it leads to, or the next page of the list.
 *
 * The same text on links to different pages is a11y-identical-links-purpose's
 * finding, and an empty link is a11y-aria-labels'.
 */
export const linkTextRule = defineRule({
  id: 'a11y-link-text',
  name: 'Link Text',
  description: 'Checks that link wording tells the reader where the link goes',
  category: 'a11y',
  weight: 8,
  run: (context: AuditContext) => {
    const $ = withStreamedParts(context.$);

    const genericLinks: GenericLink[] = [];
    let totalLinks = 0;
    /** Links without any name, which a11y-aria-labels scores */
    let unnamed = 0;

    $('a[href]').each((_, el) => {
      const $el = $(el);
      // Nobody hears a link that stays off the page, or the one in a player's fallback text
      if ($el.closest('video, audio').length > 0) return;
      const isHidden = $el.closest('[aria-hidden="true"]').length > 0 || isOffPage($, el) || hiddenByClass($, el) !== null;
      if (isHidden && !waitsToOpen($, el)) return;
      const href = $el.attr('href') || '';
      const name = linkName($, el);
      const text = name.toLowerCase();

      // Skip anchor links and javascript
      if (href.startsWith('#') || href.startsWith('javascript:')) {
        return;
      }

      totalLinks++;

      // A link with no name at all is a11y-aria-labels' finding, and a page
      // number ("2") or "X" for the network is as short as it should be
      if (name.length < MIN_LINK_LENGTH) {
        // Text that draws nothing looks like a name in the source and is none
        if (!text && isInvisibleOnly(shownText($, el))) {
          genericLinks.push({ text: '', href: href.slice(0, 50), issue: INVISIBLE_ONLY });
        } else if (!text && !isHidden) {
          unnamed++;
        }
        return;
      }

      // Check for generic patterns
      if (isGenericLinkText(text) && !isTagName(href, text) && !genericTextFits(context, text, href)) {
        genericLinks.push({
          text: name,
          href: href.slice(0, 50),
          issue: 'Generic link text - not descriptive',
        });
      }

      // Check for URL as link text
      if (/^https?:\/\//i.test(text) || /^www\./i.test(text)) {
        genericLinks.push({
          text: name.slice(0, 40),
          href: href.slice(0, 50),
          issue: 'URL used as link text',
        });
      }

    });

    if (genericLinks.length === 0) {
      const message =
        unnamed > 0
          ? `No link has generic text; ${counted(unnamed, 'link')} ${agree(unnamed, 'has', 'have')} no text at all, which a11y-aria-labels judges`
          : 'All links have descriptive text';
      return pass('a11y-link-text', message, { totalLinks, ...(unnamed > 0 && { unnamedLinks: unnamed }) });
    }

    // A link that only looks like it has text has no name, which a11y-aria-labels scores
    if (genericLinks.every((link) => link.issue === INVISIBLE_ONLY)) {
      return countedUnder('a11y-link-text', 'a11y-aria-labels', `Found ${counted(genericLinks.length, 'link')} that ${agree(genericLinks.length, 'holds', 'hold')} only invisible characters`, {
        genericLinks: genericLinks.slice(0, 10),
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
        `Found ${counted(totalIssues, 'link text accessibility issue')}`,
        {
          genericLinks: genericLinks.slice(0, 10),
          totalLinks,
          issues,
        }
      );
    }

    return warn(
      'a11y-link-text',
      `Found ${counted(totalIssues, 'link text accessibility issue')}`,
      {
        genericLinks,
        totalLinks,
        issues,
      }
    );
  },
});
