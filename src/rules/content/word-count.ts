import type { CheerioAPI } from 'cheerio';
import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn, fail } from '../define-rule.js';
import { counted } from '../count.js';
import { extractMainContent, countWords, inMainContent } from './utils/text-extractor.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { whyNotInSearch } from '../../pages/shown-instead.js';
import { isContactOrDemoUrl, isVisitorUrl } from '../visitor-url.js';
import { shownInsteadOfText } from '../../pages/script-shell.js';
import { withStreamedParts } from '../../pages/streamed.js';
import { isDocumentationUrl } from './page-kind.js';
import { forwardsTo, isUnread } from './utils/unread-page.js';

/**
 * Thresholds for word count
 */
const EXTREMELY_THIN_THRESHOLD = 100; // Fail
const THIN_CONTENT_THRESHOLD = 300; // Warn
const OPTIMAL_MIN = 500;
const OPTIMAL_MAX = 2500;

/** A place a script fills: `${item.title}`, `{{ product.name }}` */
const TO_FILL = /\$\{[^{}]{1,200}\}|\{\{[^{}]{1,200}\}\}/g;

/**
 * Where such a place says nothing about the page's text: in shown code, in the
 * basket, which is empty for a new visitor, and in a box that opens over the page
 */
const BESIDE_THE_TEXT = [
  'pre, code, script, style, dialog, [role="dialog"], [hidden]',
  ...['cart', 'basket', 'modal', 'popup', 'overlay', 'drawer', 'offcanvas', 'notification'].map((name) => `[class*="${name}" i], [id*="${name}" i]`),
].join(', ');

/** Whether the page's own content holds such places. Documentation writes them as an example */
function holdsUnfilledParts($: CheerioAPI, url: string): boolean {
  return !isDocumentationUrl(url) && $('body *').toArray().some(
    (el) => el.children.some((node) => node.type === 'text' && node.data.search(TO_FILL) !== -1) && $(el).closest(BESIDE_THE_TEXT).length === 0 && inMainContent($, el)
  );
}

/**
 * Rule: Check for thin content based on word count
 *
 * Pages with thin content (< 300 words) often struggle to rank well.
 * Search engines prefer comprehensive content that thoroughly covers a topic.
 */
export const wordCountRule = defineRule({
  id: 'content-word-count',
  name: 'Word Count',
  description: 'Counts the words in the main content and flags thin pages',
  category: 'content',
  weight: 4,
  run: async (context: AuditContext) => {
    // React sends slow parts last, and a script puts them where they belong
    const $ = withStreamedParts(context.$);

    // Extract main content (excludes nav, footer, scripts, etc.)
    const text = extractMainContent($);
    const served = countWords(text.replace(TO_FILL, ' '));

    const target = forwardsTo(context);
    if (target !== null) {
      return notMeasured('content-word-count', `Not judged: the page forwards to ${target} at once`, { wordCount: served }, 'not-applicable');
    }

    // An empty basket or list of favourites is as long as its visitor filled it
    if (served < THIN_CONTENT_THRESHOLD && isVisitorUrl(finalUrlOf(context))) {
      return notMeasured('content-word-count', "Not judged: a visitor's own page, such as a basket, a sign-in or a list of favourites", { wordCount: served }, 'not-applicable');
    }

    // Google indexes the rendered page, so a page that would be called thin is
    // counted again there: a script may have written its text
    const rendered = served < THIN_CONTENT_THRESHOLD && context.rendered$ ? countWords(extractMainContent(context.rendered$)) : 0;
    const wordCount = Math.max(served, rendered);

    if (wordCount < THIN_CONTENT_THRESHOLD && isUnread(context, $)) {
      return notMeasured(
        'content-word-count',
        `Not judged: a script writes this page's text, and the HTML holds ${served} words; audit it with rendering to count them`,
        { wordCount: served },
        'needs-render'
      );
    }

    if (wordCount < THIN_CONTENT_THRESHOLD && !context.rendered$ && holdsUnfilledParts($, finalUrlOf(context))) {
      return notMeasured(
        'content-word-count',
        `Not judged: a script fills parts of this page, whose HTML holds their patterns and ${served} words; audit it with rendering to count them`,
        { wordCount: served },
        'needs-render'
      );
    }

    const hidden = wordCount < THIN_CONTENT_THRESHOLD ? whyNotInSearch(context) : undefined;
    if (hidden) {
      return notMeasured('content-word-count', `Not judged: ${hidden}, so its ${wordCount} words are not weighed in search`, { wordCount }, 'not-applicable');
    }

    if (wordCount < THIN_CONTENT_THRESHOLD && isContactOrDemoUrl(finalUrlOf(context))) {
      return notMeasured('content-word-count', `Not judged: a contact or demo page is as long as its form needs, here ${wordCount} words`, { wordCount }, 'not-applicable');
    }

    const details = {
      wordCount,
      ...(rendered > served && { servedWordCount: served }),
      thresholds: {
        fail: EXTREMELY_THIN_THRESHOLD,
        warn: THIN_CONTENT_THRESHOLD,
        optimal: { min: OPTIMAL_MIN, max: OPTIMAL_MAX },
      },
    };

    if (wordCount < EXTREMELY_THIN_THRESHOLD) {
      const shown = shownInsteadOfText(context);
      return fail(
        'content-word-count',
        `Extremely thin content: ${wordCount} words (minimum ${EXTREMELY_THIN_THRESHOLD} recommended)`,
        {
          ...details,
          impact: 'Pages with very little content rarely rank well and may be seen as low quality',
          recommendation:
            shown === null
              ? 'Expand content to at least 300 words, or consider consolidating with other pages'
              : `The page itself holds ${counted(wordCount, 'word')}: ${shown}`,
        }
      );
    }

    if (wordCount < THIN_CONTENT_THRESHOLD) {
      return warn(
        'content-word-count',
        `Thin content detected: ${wordCount} words (${THIN_CONTENT_THRESHOLD}+ recommended)`,
        {
          ...details,
          impact:
            'Thin content may struggle to rank for competitive queries',
          recommendation:
            'Check that the page says what a visitor came for, and add what is missing. The check asks for 300 words; past that, length is no aim in itself.',
        }
      );
    }

    // Check if content is very long (informational only)
    const isVeryLong = wordCount > OPTIMAL_MAX;
    const lengthNote = isVeryLong
      ? ` (consider breaking into multiple focused articles for very long content)`
      : wordCount >= OPTIMAL_MIN
        ? ' (optimal range)'
        : '';

    return pass(
      'content-word-count',
      `Adequate content length: ${wordCount} words${lengthNote}`,
      {
        ...details,
        isOptimal: wordCount >= OPTIMAL_MIN && wordCount <= OPTIMAL_MAX,
        isVeryLong,
      }
    );
  },
});
