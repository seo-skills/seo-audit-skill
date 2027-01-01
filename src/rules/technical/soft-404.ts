import type { AuditContext, RuleOptionValues } from '../../types.js';
import { defineRule, pass, fail, readRuleOptions } from '../define-rule.js';
import { isArticlePage } from '../content/page-kind.js';
import { bodyBlocks, bodyText as visibleBodyText } from '../content/utils/visible-text.js';
import {
  MAX_WORDS_WITH_BODY_SIGNAL,
  MAX_WORDS_WITH_TITLE_SIGNAL,
  errorShapedBody,
  errorShapedHeading,
  headingsOf,
  explainsAnError,
  localErrorHeading,
  shownServerError,
} from '../../pages/error-screen.js';

export { errorShapedBody, errorShapedHeading, localErrorHeading, titleSegments } from '../../pages/error-screen.js';

/**
 * Rule: Detect soft 404 pages
 *
 * A soft 404 is a page that returns HTTP 200 but says the thing it was asked
 * for does not exist. It takes two signals: an error-shaped phrase and a thin
 * page. One alone is ordinary: long articles about 404 errors exist, and so
 * do short pages that say "not found" about something else.
 *
 * Phrases in German, Spanish, French, Italian, Dutch, Portuguese and Turkish
 * are in `local-phrases.ts`. An uncertain one, and any on a page that marks
 * itself up as an article, needs a page as thin as a body phrase does.
 *
 * A server error shown with status 200 is the same fault with another answer
 * due: it is named as one (`shownServerError`).
 */
export const soft404Rule = defineRule({
  id: 'technical-soft-404',
  name: 'Soft 404 Detection',
  description:
    'Detects pages that return HTTP 200 but display error page content (soft 404)',
  category: 'technical',
  weight: 10,
  options: {
    min_words: {
      type: 'number',
      default: MAX_WORDS_WITH_TITLE_SIGNAL,
      min: 1,
      max: 100000,
      description: 'A page with an error-shaped title or H1 fails only below this many words',
    },
    min_words_body: {
      type: 'number',
      default: MAX_WORDS_WITH_BODY_SIGNAL,
      min: 1,
      max: 100000,
      description: 'A page whose text alone says it is gone fails only below this many words',
    },
    extra_title_phrases: {
      type: 'string[]',
      default: [],
      description: 'More title or H1 segments that mean "this page does not exist", such as your CMS default',
    },
    extra_body_phrases: {
      type: 'string[]',
      default: [],
      description: 'More phrases in the text that mean "this page does not exist"',
    },
  },
  run: async (context: AuditContext, options?: RuleOptionValues) => {
    const { statusCode, $ } = context;
    const opts = readRuleOptions(soft404Rule, options);
    const maxWordsTitle = opts.min_words as number;
    const maxWordsBody = opts.min_words_body as number;
    const extraTitle = opts.extra_title_phrases as readonly string[];
    const extraBody = opts.extra_body_phrases as readonly string[];

    // If the server correctly returns 404, this rule passes
    if (statusCode === 404) {
      return pass('technical-soft-404', 'Page correctly returns 404 status code', { statusCode });
    }

    // Only check for soft 404 when the status code is 200
    if (statusCode !== 200) {
      return pass(
        'technical-soft-404',
        'Page does not return 200 status code; not a soft 404 candidate',
        { statusCode }
      );
    }

    const { title, h1, wordCount } = headingsOf($);
    const bodyText = visibleBodyText($);

    const indicators: string[] = [];
    const localHeading = (text: string): string | null => {
      const match = localErrorHeading(text);
      if (!match) return null;
      // Markup only, no address: a post that is gone still has the address of one
      return wordCount < maxWordsBody || (match.certain && !isArticlePage($, '')) ? match.phrase : null;
    };

    if (wordCount < maxWordsTitle && !explainsAnError($)) {
      const titleMatch = errorShapedHeading(title, extraTitle) ?? localHeading(title);
      if (titleMatch) indicators.push(`title reads "${titleMatch}"`);
      const h1Match = errorShapedHeading(h1, extraTitle) ?? localHeading(h1);
      if (h1Match) indicators.push(`H1 reads "${h1Match}"`);
    }

    if (wordCount < maxWordsBody) {
      const bodyMatch = errorShapedBody(bodyText, extraBody, bodyBlocks($));
      if (bodyMatch) indicators.push(`the text says "${bodyMatch}"`);
    }

    if (indicators.length > 0) {
      return fail(
        'technical-soft-404',
        `Page returns 200 but appears to be a soft 404: ${indicators.join('; ')}, on a page of ${wordCount} words`,
        {
          statusCode,
          indicators,
          title: title || '(empty)',
          h1: h1 || '(empty)',
          wordCount,
          fix: 'Return a proper 404 status code for pages that do not exist',
        }
      );
    }

    const serverError = shownServerError(context);
    if (serverError !== null) {
      return fail('technical-soft-404', `Page returns 200 but shows a server error: "${serverError}", on a page of ${wordCount} words`, {
        statusCode,
        indicators: [`the page is headed "${serverError}"`],
        title: title || '(empty)',
        h1: h1 || '(empty)',
        wordCount,
        recommendation:
          'Find out why the server fails at this address, and answer such a failure with a 5xx status, so that search engines come back instead of indexing the error',
      });
    }

    return pass('technical-soft-404', 'Page does not appear to be a soft 404', { statusCode, wordCount });
  },
});
