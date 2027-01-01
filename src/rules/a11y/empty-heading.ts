import type { AuditContext } from '../../types.js';
import { withStreamedParts } from '../../pages/streamed.js';
import { countedUnder, defineRule, notMeasured, pass, fail } from '../define-rule.js';
import { headingLevel, isLoading, isWrittenByScript, readText, visibleText } from './visible-text.js';
import type { CheerioAPI } from 'cheerio';
import { agree, counted, every } from '../count.js';

/**
 * The page's headings and the empty ones among them. `byScript` counts those
 * whose text a framework's script writes (`<h1 v-html="name">`): the source
 * does not say it, and once the script has run (`hasRun`) an empty one is empty.
 */
function readHeadings($: CheerioAPI, hasRun = false) {
  const empty: { tag: string; reason: string }[] = [];
  let total = 0;
  let firstH1Empty = false;
  let byScript = 0;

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
    if (!hasRun && isWrittenByScript($, el)) {
      byScript++;
      return;
    }
    // The page's first H1 being empty is core-h1-present's finding
    if (el === $('h1').get(0) && !visibleText($el.text())) {
      firstH1Empty = true;
      return;
    }

    empty.push({ tag, reason: 'no text, labelled image, or ARIA label' });
  });

  return { empty, total, firstH1Empty, byScript };
}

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
    let read = readHeadings(withStreamedParts(context.$));
    // What a script wrote is read where it has run
    if (read.byScript > 0 && context.rendered$) read = readHeadings(context.rendered$, true);
    const { empty, total, firstH1Empty, byScript } = read;

    const details = { url, total, empty };

    if (empty.length > 0) {
      return fail('a11y-empty-heading', `${counted(empty.length, 'empty heading')} found`, details);
    }

    if (firstH1Empty) {
      return countedUnder('a11y-empty-heading', 'core-h1-present', 'The H1 is empty', details);
    }

    if (byScript > 0) {
      return notMeasured(
        'a11y-empty-heading',
        `${counted(byScript, 'heading')} ${agree(byScript, 'has', 'have')} a text a script writes; what ${agree(byScript, 'it says', 'they say')} needs a rendered check`,
        { ...details, writtenByScript: byScript },
        'needs-render'
      );
    }

    return pass(
      'a11y-empty-heading',
      total > 0 ? `${every(total, 'heading')} ${total === 1 ? 'has' : 'have'} content` : 'No headings on the page',
      details
    );
  },
});
