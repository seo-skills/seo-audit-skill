import type { CheerioAPI } from 'cheerio';
import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn, fail } from '../define-rule.js';
import { onErrorScreen } from '../error-screen.js';
import { countWords } from '../content/utils/text-extractor.js';
import { isBotProtection } from '../../pages/bot-protection.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { whyNotInSearch } from '../../pages/shown-instead.js';
import { isVisitorUrl } from '../visitor-url.js';
import { forwardsTo, isUnread, textIsInScript } from '../content/utils/unread-page.js';

/** An article with this many words of running text is content, not the card of a product or a post */
const ARTICLE_WORDS = 100;

/** Whether an `<article>` holds the page's content: the only one, the one with the H1, or one with text to read */
function isContentArticle($: CheerioAPI): boolean {
  const articles = $('article');
  if (articles.length < 2) return articles.length === 1;
  return articles.toArray().some((el) => $(el).find('h1').length > 0 || $(el).find('p').text().trim().split(/\s+/).length >= ARTICLE_WORDS);
}

/**
 * Rule: Content Structure for AI Extraction
 *
 * Checks whether the page has a clear content structure that AI systems can
 * reliably extract and summarize. Generative engines prefer pages where the
 * main content area is clearly delineated, headings follow a logical
 * hierarchy, prose paragraphs provide context, and structured data (lists
 * or tables) organizes facts.
 *
 * Four signals are evaluated:
 * 1. Has a main content area (<main>, <article>, or [role="main"])
 * 2. Has hierarchical headings (h1 -> h2 -> h3)
 * 3. Has paragraph text (not just lists/tables)
 * 4. Has structured lists or tables for data
 *
 * Scoring:
 * - 4 signals: pass
 * - 3 signals: warn
 * - 0-2 signals: fail
 */
export const contentStructureRule = defineRule({
  id: 'geo-content-structure',
  name: 'Content Structure for AI',
  description:
    'Checks if the page has clear content structure for AI extraction (main area, heading hierarchy, paragraphs, structured data)',
  category: 'geo',
  weight: 25,
  run: (context: AuditContext) => {
    const error = onErrorScreen('geo-content-structure', context);
    if (error) return error;
    if (isBotProtection(context)) {
      return notMeasured('geo-content-structure', 'Not judged: a bot protection page answered in place of this page', undefined, 'could-not-verify');
    }
    const target = forwardsTo(context);
    if (target !== null) {
      return notMeasured('geo-content-structure', `Not judged: the page forwards to ${target} at once`, undefined, 'not-applicable');
    }
    if (isVisitorUrl(finalUrlOf(context))) {
      return notMeasured('geo-content-structure', "Not judged: a visitor's own page, such as a basket, a sign-in or a list of favourites", undefined, 'not-applicable');
    }
    if (isUnread(context)) {
      return notMeasured('geo-content-structure', "Not judged: a script writes this page's content; audit it with rendering to read its structure", undefined, 'needs-render');
    }
    // Where a script writes the content, its structure is in the rendered page
    const $ = context.rendered$ && textIsInScript(context.$) ? context.rendered$ : context.$;

    const signals: string[] = [];
    const missingSignals: string[] = [];

    // Signal 1: Has a main content area
    const hasMainArea =
      $('main').length > 0 ||
      isContentArticle($) ||
      $('[role="main"]').length > 0;

    if (hasMainArea) {
      signals.push('main content area');
    } else {
      missingSignals.push('main content area (<main>, <article>, or [role="main"])');
    }

    // Signal 2: Has hierarchical headings (h1 -> h2 -> h3)
    const headings: number[] = [];
    $('h1, h2, h3, h4, h5, h6').each((_, el) => {
      const tagName = el.tagName?.toLowerCase() || '';
      const level = parseInt(tagName.replace('h', ''), 10);
      if (!Number.isNaN(level)) {
        headings.push(level);
      }
    });

    // Check that we have at least two different heading levels in descending order
    const uniqueLevels = [...new Set(headings)].sort((a, b) => a - b);
    const hasHierarchy = uniqueLevels.length >= 2 && uniqueLevels[0] <= 2;

    if (hasHierarchy) {
      signals.push('hierarchical headings');
    } else {
      missingSignals.push(
        'hierarchical headings (h1 followed by h2, h3, etc.)'
      );
    }

    // Signal 3: Has paragraph text (not just lists/tables)
    const paragraphs = $('p');
    let totalParagraphWords = 0;
    paragraphs.each((_, el) => {
      const text = $(el).text().trim();
      // Chinese and Japanese put no spaces between words
      totalParagraphWords += countWords(text);
    });

    const hasParagraphs = totalParagraphWords >= 30;

    if (hasParagraphs) {
      signals.push('paragraph content');
    } else {
      missingSignals.push(
        'paragraph content (at least 30 words of prose in <p> elements)'
      );
    }

    // Signal 4: Has structured lists or tables for data
    const hasLists = $('ul, ol, dl').length > 0;
    // An old page lays its columns out in a table; one with headers or a caption holds data
    const hasTables = $('table').not('[role="presentation" i], [role="none" i]').toArray().some((el) => $(el).find('th, caption').length > 0);
    const hasStructuredData = hasLists || hasTables;

    if (hasStructuredData) {
      signals.push('structured data (lists/tables)');
    } else {
      missingSignals.push('structured data (<ul>, <ol>, <dl>, or a <table> with <th>)');
    }

    const signalCount = signals.length;

    const details: Record<string, unknown> = {
      presentSignals: signals,
      missingSignals,
      signalCount,
      headingLevels: uniqueLevels,
      paragraphWordCount: totalParagraphWords,
      hasLists,
      hasTables,
    };

    if (signalCount === 4) {
      return pass(
        'geo-content-structure',
        'Page has excellent content structure for AI extraction (all 4 signals present)',
        details
      );
    }

    const hidden = whyNotInSearch(context);
    if (hidden) {
      return notMeasured('geo-content-structure', `Not judged: ${hidden}, so AI answers built on search do not show it`, details, 'not-applicable');
    }

    if (signalCount === 3) {
      return warn(
        'geo-content-structure',
        `Partial content structure (${signalCount}/4 signals). Missing: ${missingSignals.join('; ')}`,
        details
      );
    }

    return fail(
      'geo-content-structure',
      `Poor content structure for AI extraction (${signalCount}/4 signals). Missing: ${missingSignals.join('; ')}`,
      {
        ...details,
        recommendation:
          'Add a clear <main> or <article> area, use hierarchical headings, write paragraph prose, and include lists or tables for structured information',
      }
    );
  },
});
