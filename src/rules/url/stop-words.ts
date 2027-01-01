import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { lowerCaseAddress, pathText } from '../url-text.js';
import { counted } from '../count.js';
import { siteName } from '../../shared/site-name.js';

/**
 * Common English stop words that don't add SEO value to URLs
 * Based on common SEO recommendations
 */
const STOP_WORDS = new Set([
  // Articles
  'a',
  'an',
  'the',

  // Prepositions
  'about',
  'above',
  'after',
  'at',
  'before',
  'below',
  'between',
  'by',
  'for',
  'from',
  'in',
  'into',
  'of',
  'on',
  'to',
  'under',
  'with',
  'without',

  // Conjunctions
  'and',
  'but',
  'or',
  'nor',
  'so',
  'yet',

  // Pronouns
  'i',
  'me',
  'my',
  'you',
  'your',
  'he',
  'she',
  'it',
  'its',
  'we',
  'our',
  'they',
  'their',
  'this',
  'that',
  'these',
  'those',
  'which',
  'who',
  'whom',

  // Common verbs
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'have',
  'has',
  'had',
  'do',
  'does',
  'did',
  'can',
  'could',
  'will',
  'would',
  'should',

  // Other common words
  'just',
  'only',
  'also',
  'very',
  'really',
  'now',
  'then',
  'here',
  'there',
  'when',
  'where',
  'why',
  'how',
  'all',
  'each',
  'every',
  'both',
  'few',
  'more',
  'most',
  'other',
  'some',
  'any',
  'no',
  'not',
]);

/**
 * Words that should be kept even if they appear in stop word lists
 * (they may be important for clarity)
 */
const KEEP_WORDS = new Set([
  'how-to',
  'howto',
  'what-is',
  'whatis',
]);

/** Names made of stop words, as they stand between hyphens: a to-do list, everything from A to Z */
const NAMES = [['to', 'do'], ['to', 'dos'], ['a', 'to', 'z']];

/** Whether the word at this place of a segment is part of such a name */
const isInName = (words: string[], at: number): boolean =>
  NAMES.some((name) => name.some((_, start) => at - start >= 0 && name.every((word, i) => words[at - start + i] === word)));

/**
 * Threshold for warning - if stop words make up this percentage of the slug
 */
const STOP_WORD_RATIO_THRESHOLD = 0.4; // 40%

/** Words that turn a sentence round: "do not sell" without them says "sell" */
const NEGATIONS = new Set(
  'not no never none nor neither without cannot dont doesnt didnt isnt arent wasnt werent wont wouldnt cant couldnt shouldnt hasnt havent hadnt mustnt'.split(' ')
);

/** Words a question begins with: "how much does a chatbot cost" is one only with them */
const QUESTION_WORDS = new Set(
  'how what when where which who whom whose why is are was were do does did can could will would should has have am may must'.split(' ')
);

/** Whether a slug still says the same without its stop words */
const canLoseWords = (words: string[]): boolean =>
  !QUESTION_WORDS.has(words[0]!) &&
  // `don-t` is split at its apostrophe
  !words.some((word, at) => NEGATIONS.has(word) || (word === 't' && NEGATIONS.has(`${words[at - 1]}t`)));

/** Shorter slugs lose their meaning, not their length, when a word goes */
const MIN_WORDS = 3;

/** Between the words of a camelCase name. An acronym is one word: `HTMLGuide` is "HTML" and "Guide" */
const CAMEL_CASE = /(?<=[\p{Ll}\p{N}])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u;

/**
 * Analyze URL for stop words
 */
function analyzeStopWords(url: string): {
  path: string;
  words: string[];
  stopWords: string[];
  stopWordRatio: number;
  suggestions: string[];
} {
  try {
    const urlObj = new URL(url);
    const path = pathText(urlObj);

    // Extract words from path segments
    const segments = path.split('/').filter((s) => s.length > 0);

    // In a path of mixed case, IT and WHO are names and not "it" and "who"
    const mixedCase = /\p{Ll}/u.test(path);

    // Split segments by hyphens/underscores to get individual words
    const words: string[] = [];
    // In the site's own paths its name is that name: on who.int, "who" is the organisation
    const names = new Set<string>([siteName(urlObj.hostname) ?? '']);
    const wordsOf: string[][] = [];
    for (const segment of segments) {
      // Remove file extension
      const cleanSegment = segment.replace(/\.[^.]+$/, '');
      // Split by hyphens, underscores, or camelCase
      const segmentWords = cleanSegment
        .split(/[-_]/)
        .flatMap((w) => w.split(CAMEL_CASE))
        .filter((w) => w.length > 0);
      wordsOf.push(segmentWords.map(lowerCaseAddress));
      for (const written of segmentWords) {
        const word = lowerCaseAddress(written);
        words.push(word);
        if (mixedCase && /^\p{Lu}{2,}$/u.test(written)) names.add(word);
      }
    }

    if (words.length === 0) {
      return {
        path,
        words: [],
        stopWords: [],
        stopWordRatio: 0,
        suggestions: [],
      };
    }

    // Find stop words (excluding important compound words)
    const isStopWord = (word: string) => STOP_WORDS.has(word) && !names.has(word);
    // `/about`, `/who-we-are` and `/what-we-do` are names: without its stop
    // words such a short segment says nothing
    const isPhrase = (segment: string[]) => segment.length <= MIN_WORDS && segment.filter((word) => !isStopWord(word)).length < 2;
    const stopWords = wordsOf.filter((segment) => !isPhrase(segment)).flatMap((segment) => segment.filter((_, at) => !isInName(segment, at))).filter((word) => {
      // Check if it's part of a compound word we should keep
      for (const keep of KEEP_WORDS) {
        if (path.toLowerCase().includes(keep)) {
          const keepWords = keep.split('-');
          if (keepWords.includes(word)) {
            return false;
          }
        }
      }
      return isStopWord(word);
    });

    const stopWordRatio = words.length > 0 ? stopWords.length / words.length : 0;

    // Generate suggestions
    const suggestions: string[] = [];
    let sameMeaning = true;
    if (stopWords.length > 0) {
      // The same address without its stop words: the folders stay, and a
      // segment that is a name (/about, /who-we-are) or nothing else keeps it
      const shorter = segments.map((segment, at) => {
        if (isPhrase(wordsOf[at]!)) return lowerCaseAddress(segment);
        const [, name, extension] = /^(.*?)(\.[^.]+)?$/.exec(segment)!;
        const parts = name.split(/[-_]/).filter((word) => word.length > 0);
        const lower = parts.map(lowerCaseAddress);
        const kept = parts.filter((_, i) => !isStopWord(lower[i]!) || isInName(lower, i));
        if (kept.length === 0) return segment;
        // No address is better than one that says something else, or nothing
        if (wordsOf[at]!.some(isStopWord) && (kept.length < 2 || !canLoseWords(wordsOf[at]!))) sameMeaning = false;
        return lowerCaseAddress(kept.join('-')) + (extension ?? '');
      });
      const suggestion = `/${shorter.join('/')}`;
      if (sameMeaning && suggestion !== lowerCaseAddress(path).replace(/\/$/, '')) suggestions.push(`For a new address: ${suggestion}. Leave a published one as it is`);
    }

    return {
      path,
      words,
      stopWords: [...new Set(stopWords)], // Unique stop words
      stopWordRatio,
      suggestions,
    };
  } catch {
    return {
      path: url,
      words: [],
      stopWords: [],
      stopWordRatio: 0,
      suggestions: [],
    };
  }
}

/**
 * Rule: Check for stop words in URL slugs
 */
export const stopWordsRule = defineRule({
  id: 'url-stop-words',
  name: 'URL Stop Words',
  description:
    'Flags common stop words (a, an, the, of, etc.) in URL slugs that add length without SEO value',
  category: 'url',
  weight: 10,
  run: async (context: AuditContext) => {
    const { url } = context;
    const analysis = analyzeStopWords(url);

    const details = {
      url,
      path: analysis.path,
      words: analysis.words,
      stopWordsFound: analysis.stopWords,
      stopWordCount: analysis.stopWords.length,
      stopWordRatio: Math.round(analysis.stopWordRatio * 100),
      suggestions: analysis.suggestions,
    };

    // No stop words found
    if (analysis.stopWords.length === 0) {
      return pass(
        'url-stop-words',
        analysis.words.some((word) => STOP_WORDS.has(word)) ? 'URL has no stop words to leave out: those in it are part of a name' : 'URL contains no stop words',
        details
      );
    }

    // Stop words found but ratio is acceptable
    if (analysis.stopWordRatio <= STOP_WORD_RATIO_THRESHOLD) {
      return pass(
        'url-stop-words',
        `URL contains ${counted(analysis.stopWords.length, 'stop word')} but ratio is acceptable (${Math.round(analysis.stopWordRatio * 100)}%)`,
        details
      );
    }

    // Without its stop words "/about" has no name left and "/our-data" one word
    if (analysis.words.length < MIN_WORDS) {
      return pass('url-stop-words', 'URL is too short for its stop words to matter', details);
    }

    // High ratio of stop words
    return warn(
      'url-stop-words',
      `URL contains ${analysis.stopWords.length} stop words (${analysis.stopWords.join(', ')}): ${Math.round(analysis.stopWordRatio * 100)}% of the words in its path`,
      details
    );
  },
});
