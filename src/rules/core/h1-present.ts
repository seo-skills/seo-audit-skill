import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import type { Cheerio, CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { visibleText } from '../a11y/visible-text.js';

/** What a heading says: its text, else the alt of its images (a logo), else its ARIA label. '' when nobody can see any of it */
function headingText($: CheerioAPI, h1: Cheerio<Element>): string {
  const alts = h1.find('img[alt], input[type="image"][alt]').toArray().map((img) => visibleText($(img).attr('alt')));
  return visibleText(h1.text()) || alts.filter(Boolean).join(' ') || visibleText(h1.attr('aria-label'));
}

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
    const { $ } = context;
    const h1Elements = $('h1');

    if (h1Elements.length === 0) {
      return fail(
        'core-h1-present',
        'No <h1> tag found in the document',
        { found: false, count: 0 }
      );
    }

    const h1Text = headingText($, h1Elements.first());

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
