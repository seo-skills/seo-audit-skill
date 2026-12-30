import type { CheerioAPI } from 'cheerio';
import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { inMainContent, mainContentWithout, tokenize, countSentences, notEnglishBecause,
  readsAsEnglish,
  declaredLanguage,
} from './utils/text-extractor.js';
import { nodesAbove, nodesWithin } from './utils/nesting.js';
import { listsOtherPages } from './page-kind.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import {
  calculateFleschKincaid,
  getReadingLevelDescription,
} from './utils/syllable-counter.js';

/**
 * Flesch-Kincaid score thresholds
 */
const OPTIMAL_MIN = 60; // Standard readability
const OPTIMAL_MAX = 70; // 8th-9th grade level
const ACCEPTABLE_MIN = 50; // Fairly difficult
const ACCEPTABLE_MAX = 80; // Easy
const MIN_WORDS_FOR_CHECK = 100; // Five sentences of API reference swing the score by 20 points
const MAX_PROSE_SENTENCE = 35; // Words per sentence; edited prose averages 15 to 25
const ENOUGH_PROSE = 150; // Words of sentences that speak for a page of labels and cards too

/** Code and form fields: neither is the page's writing */
const NOT_WRITING = 'pre, form, select, textarea, button';

const HOLDS_BLOCKS = 'p, div, ul, ol, li, dl, dd, table, blockquote, section, article, h1, h2, h3, h4, h5, h6, pre, form';

/** The blocks that end as sentences do, in the page's main content */
function proseBlocks($: CheerioAPI): string[] {
  const holdsBlocks = nodesAbove($, HOLDS_BLOCKS);
  const notWriting = nodesWithin($, NOT_WRITING);
  return $('p, blockquote, dd, li, td, div, section')
    .toArray()
    .filter((el) => (el.name === 'p' || !holdsBlocks.has(el)) && !notWriting.has(el) && inMainContent($, el))
    .map((el) => $(el).text().replace(/\s+/g, ' ').trim())
    .filter((text) => /[.!?]["'”’)]*$/.test(text));
}

/** A shop prints the same description beside the picture and in its tab: it is read once */
const proseOf = ($: CheerioAPI): string => [...new Set(proseBlocks($))].join('\n');

/** Words of the blocks that repeat an earlier one */
function printedAgain($: CheerioAPI): number {
  const blocks = proseBlocks($);
  return tokenize(blocks.join('\n')).length - tokenize([...new Set(blocks)].join('\n')).length;
}

/**
 * Rule: Analyze content readability using Flesch-Kincaid
 *
 * Flesch-Kincaid Reading Ease:
 * - 90-100: Very Easy (5th grade)
 * - 80-90: Easy (6th grade)
 * - 70-80: Fairly Easy (7th grade)
 * - 60-70: Standard (8th-9th grade) - TARGET for general audience
 * - 50-60: Fairly Difficult (10th-12th grade)
 * - 30-50: Difficult (college)
 * - 0-30: Very Difficult (college graduate)
 */
export const readingLevelRule = defineRule({
  id: 'content-reading-level',
  name: 'Reading Level',
  description: 'Analyzes content readability using Flesch-Kincaid score',
  category: 'content',
  weight: 3,
  run: async (context: AuditContext) => {
    const { $ } = context;

    // Extract main content
    const mainContent = mainContentWithout($, NOT_WRITING);
    const allWords = tokenize(mainContent);
    const allSentences = countSentences(mainContent);

    // The Flesch formula and its syllable counter are English: on any other
    // language they report every page as very easy reading (issue #17)
    if (!readsAsEnglish($, allWords)) {
      const lang = declaredLanguage($);
      return notMeasured(
        'content-reading-level',
        `Readability not measured: the Flesch reading-ease formula is calibrated for English, and ${notEnglishBecause($)}`,
        { wordCount: allWords.length, language: lang },
        'unsupported'
      );
    }

    // Skip check for very short content
    if (allWords.length < MIN_WORDS_FOR_CHECK) {
      return pass(
        'content-reading-level',
        `Content too short for readability analysis (${allWords.length} words)`,
        {
          wordCount: allWords.length,
          sentenceCount: allSentences,
          skipped: true,
          reason: `Minimum ${MIN_WORDS_FOR_CHECK} words required for meaningful readability analysis`,
        }
      );
    }

    // Titles and the first lines of other pages are not this page's writing
    if (listsOtherPages($, finalUrlOf(context))) {
      return notMeasured(
        'content-reading-level',
        'Readability not measured: the page lists other pages',
        {
          score: parseFloat(calculateFleschKincaid(allWords, allSentences).toFixed(1)),
          avgWordsPerSentence: parseFloat((allWords.length / allSentences).toFixed(1)),
          wordCount: allWords.length,
          sentenceCount: allSentences,
        },
        'not-applicable'
      );
    }

    // Sentence length drives the formula. Menus, tables, prices and card grids
    // are not sentences: they run on for hundreds of words, or end after two,
    // and pull the score either way. Only what is written as sentences is read
    let words = allWords;
    let sentenceCount = allSentences;
    const runsOn = words.length / sentenceCount > MAX_PROSE_SENTENCE;
    const prose = proseOf($);
    const proseWords = tokenize(prose);
    // Text written without paragraph tags cannot be told apart, and is read whole
    if (runsOn || proseWords.length > 0 || $('p, li').length > 0) {
      words = proseWords;
      // A few teasers on a listing do not speak for a page of labels
      const half = Math.max(0, allWords.length - printedAgain($)) / 2;
      if (words.length < Math.max(MIN_WORDS_FOR_CHECK, runsOn ? half : Math.min(half, ENOUGH_PROSE))) {
        return notMeasured(
          'content-reading-level',
          `Readability not measured: the text is mostly lists, labels or tables (${Math.round(allWords.length / allSentences)} words between full stops), not sentences`,
          {
            // Of the whole text: recorded as a page metric, not a verdict
            score: parseFloat(calculateFleschKincaid(allWords, allSentences).toFixed(1)),
            avgWordsPerSentence: parseFloat((allWords.length / allSentences).toFixed(1)),
            wordCount: allWords.length,
            sentenceCount: allSentences,
          },
          'not-applicable'
        );
      }
      sentenceCount = countSentences(prose);
    }

    // Calculate Flesch-Kincaid score
    const score = calculateFleschKincaid(words, sentenceCount);
    const levelDescription = getReadingLevelDescription(score);

    const details = {
      score: parseFloat(score.toFixed(1)),
      levelDescription,
      wordCount: words.length,
      sentenceCount,
      avgWordsPerSentence: parseFloat((words.length / sentenceCount).toFixed(1)),
      thresholds: {
        optimal: { min: OPTIMAL_MIN, max: OPTIMAL_MAX },
        acceptable: { min: ACCEPTABLE_MIN, max: ACCEPTABLE_MAX },
      },
    };

    // Optimal readability (60-70)
    if (score >= OPTIMAL_MIN && score <= OPTIMAL_MAX) {
      return pass(
        'content-reading-level',
        `Optimal readability: ${details.score} (${levelDescription})`,
        {
          ...details,
          note: 'Content is accessible to a general audience while maintaining substance',
        }
      );
    }

    // Acceptable but not optimal
    if (score >= ACCEPTABLE_MIN && score <= ACCEPTABLE_MAX) {
      const isSimple = score > OPTIMAL_MAX;

      return pass(
        'content-reading-level',
        `Acceptable readability: ${details.score} (${levelDescription})`,
        {
          ...details,
          recommendation: isSimple
            ? 'Content may be too simple for some topics. Consider adding more technical depth if appropriate.'
            : 'Content could be simplified for broader accessibility. Use shorter sentences and simpler vocabulary.',
        }
      );
    }

    // Outside acceptable range
    if (score < ACCEPTABLE_MIN) {
      return warn(
        'content-reading-level',
        `Content may be too complex: ${details.score} (${levelDescription})`,
        {
          ...details,
          impact:
            'Complex content may alienate general audiences and reduce engagement',
          recommendation:
            'Simplify language by: using shorter sentences, replacing jargon with common words, breaking long paragraphs into smaller chunks, and using bullet points for lists.',
          note: 'Technical content for expert audiences may legitimately score lower.',
        }
      );
    }

    // Too simple (score > 80)
    return warn(
      'content-reading-level',
      `Content reads very easily: ${details.score} (${levelDescription})`,
      {
        ...details,
        impact:
          'Easy to read is good for most readers; on a subject that needs depth, very short sentences can leave it out',
        recommendation:
          'If the page is meant to be this easy to read (instructions, help, a story), leave it. Otherwise check that it covers its subject in enough depth, and join some of the very short sentences.',
      }
    );
  },
});
