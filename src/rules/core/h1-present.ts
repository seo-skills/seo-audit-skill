import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { onErrorScreen } from '../error-screen.js';
import type { Cheerio, CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { isLoading, visibleText } from '../a11y/visible-text.js';

/** What a heading says: its text, else the alt of its images (a logo), else its ARIA label. '' when nobody can see any of it */
function headingText($: CheerioAPI, h1: Cheerio<Element>): string {
  const alts = h1.find('img[alt], input[type="image"][alt]').toArray().map((img) => visibleText($(img).attr('alt')));
  return visibleText(h1.text()) || alts.filter(Boolean).join(' ') || visibleText(h1.attr('aria-label'));
}

/** Whether a script of the page's framework writes the element's text: the served HTML holds only the instruction */
const WRITTEN_BY_SCRIPT = '[v-html], [v-text]';

/**
 * Rule: Check that at least one <h1> tag exists in the document
 */
export const h1PresentRule = defineRule({
  id: 'core-h1-present',
  name: 'H1 Tag Present',
  description: 'Checks that at least one <h1> tag exists in the document',
  category: 'core',
  // Raised from 1 in 5.0.0. Every core presence check sat at the bottom of a
  // scale running to 25, so a page missing this lost a single weight-point
  // while canonical edge cases passed vacuously at 6-8. A blank document
  // scored 84/100. A primary on-page relevance signal and a structural requirement for
  // accessibility.
  weight: 15,
  run: async (context: AuditContext) => {
    const error = onErrorScreen('core-h1-present', context);
    if (error) return error;
    const { $ } = context;
    const h1Elements = $('h1');

    if (h1Elements.length === 0) {
      return fail(
        'core-h1-present',
        'No <h1> tag found in the document',
        { found: false, count: 0 }
      );
    }

    const headings = h1Elements.toArray();
    // An empty one beside it is a11y-empty-heading's finding
    const h1Text = headings.map((el) => headingText($, $(el))).find(Boolean);

    if (!h1Text && !context.rendered$ && headings.some((el) => $(el).is(WRITTEN_BY_SCRIPT) || $(el).find(WRITTEN_BY_SCRIPT).length > 0)) {
      return notMeasured(
        'core-h1-present',
        'The H1 is empty in the HTML the server sends, and a script writes its text (v-html or v-text): rerun with --render',
        { found: true, writtenByScript: true, count: h1Elements.length },
        'needs-render'
      );
    }

    if (!h1Text && headings.some((el) => isLoading($, el))) {
      return notMeasured(
        'core-h1-present',
        'The H1 is a loading placeholder (aria-busy): a script writes its text, which js-rendered-h1 checks in a browser',
        { found: true, loading: true, count: h1Elements.length },
        context.rendered$ ? 'not-applicable' : 'needs-render'
      );
    }

    if (!h1Text) {
      return fail(
        'core-h1-present',
        'H1 tag exists but is empty',
        { found: true, empty: true, count: h1Elements.length }
      );
    }

    return pass(
      'core-h1-present',
      'H1 tag is present',
      { found: true, count: h1Elements.length, text: h1Text }
    );
  },
});
