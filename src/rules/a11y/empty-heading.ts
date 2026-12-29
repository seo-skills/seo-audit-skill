import type { AuditContext } from '../../types.js';
import { withStreamedParts } from '../../pages/streamed.js';
import { countedUnder, defineRule, pass, fail } from '../define-rule.js';
import { headingLevel, isLoading, readText, visibleText } from './visible-text.js';
import { counted, every } from '../count.js';

/**
 * Rule: Check that headings contain content
 *
 * Screen reader users navigate by heading. An empty one appears in that list as
 * a dead entry, and it breaks the document outline for everyone parsing it —
 * search engines included.
 */
export const emptyHeadingRule = defineRule({
  id: 'a11y-empty-heading',
  name: 'Headings Contain Content',
  description: 'Checks that no heading element is empty or inaccessible',
  category: 'a11y',
  weight: 5,
  run: (context: AuditContext) => {
    const { url } = context;
    const $ = withStreamedParts(context.$);

    const empty: { tag: string; reason: string }[] = [];
    let total = 0;
    let firstH1Empty = false;

    $('h1, h2, h3, h4, h5, h6').each((_, el) => {
      const $el = $(el);
      if (headingLevel($, el) === null) return;
      total++;

      const tag = (el as { tagName?: string }).tagName ?? 'h?';
      // What aria-hidden takes out, and characters that draw nothing, are not read
      const text = readText($, el);
      // An image with alt text inside a heading names it perfectly well.
      const imgAlt = $el.find('img[alt]').toArray().some((img) => visibleText($(img).attr('alt')));

      if (text || imgAlt) return;
      // Nor is one whose link or icon has a label: `<h2><a aria-label="Mozilla Ads"><svg>`
      const labelled = $el
        .find('a, button, svg, img, [role]')
        .toArray()
        .some((part) => visibleText($(part).attr('aria-label')) !== '' && $(part).closest('[aria-hidden="true"]').length === 0);
      if (labelled) return;
      if (visibleText($el.attr('aria-label')) || $el.attr('aria-labelledby')?.trim()) return;
      if (isLoading($, el)) return;
      // The page's first H1 being empty is core-h1-present's finding
      if (el === $('h1').get(0) && !visibleText($el.text())) {
        firstH1Empty = true;
        return;
      }

      empty.push({ tag, reason: 'no text, labelled image, or ARIA label' });
    });

    const details = { url, total, empty };

    if (empty.length > 0) {
      return fail('a11y-empty-heading', `${counted(empty.length, 'empty heading')} found`, details);
    }

    if (firstH1Empty) {
      return countedUnder('a11y-empty-heading', 'core-h1-present', 'The H1 is empty', details);
    }

    return pass(
      'a11y-empty-heading',
      total > 0 ? `${every(total, 'heading')} ${total === 1 ? 'has' : 'have'} content` : 'No headings on the page',
      details
    );
  },
});
