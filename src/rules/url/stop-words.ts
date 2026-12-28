import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { lowerCaseAddress, pathText } from '../url-text.js';
import { counted } from '../count.js';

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

/**
 * Threshold for warning - if stop words make up this percentage of the slug
 */
const STOP_WORD_RATIO_THRESHOLD = 0.4; // 40%

/** Shorter slugs lose their meaning, not their length, when a word goes */
const MIN_WORDS = 3;

/** Between the words of a camelCase name. An acronym is one word: `HTMLGuide` is "HTML" and "Guide" */
const CAMEL_CASE = /(?<=[\p{Ll}\p{N}])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u;

/** `www.example.co.uk` is "example": the `co` belongs to the suffix */
const SUFFIX_PART = /^(?:com?|org|net|gov|edu|ac)$/;

/** The name in a hostname. In the site's own paths it is that name: on who.int, "who" is the organisation */
function siteName(hostname: string): string | undefined {
  const labels = hostname.split('.').slice(0, -1);
  if (labels.length > 1 && SUFFIX_PART.test(labels.at(-1)!)) labels.pop();
  return labels.at(-1);
}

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
    const names = new Set<string>([siteName(urlObj.hostname) ?? '']);
    // How often a word is a whole folder or page name, as in `/about/team`: there it is the name, not filler
    const wholeSegments = new Map<string, number>();
    for (const segment of segments) {
      // Remove file extension
      const cleanSegment = segment.replace(/\.[^.]+$/, '');
      // Split by hyphens, underscores, or camelCase
      const segmentWords = cleanSegment
        .split(/[-_]/)
        .flatMap((w) => w.split(CAMEL_CASE))
        .filter((w) => w.length > 0);
      if (segmentWords.length === 1) {
        const only = lowerCaseAddress(segmentWords[0]!);
        wholeSegments.set(only, (wholeSegments.get(only) ?? 0) + 1);
      }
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
    const stopWords = words.filter((word) => {
      // Check if it's part of a compound word we should keep
      for (const keep of KEEP_WORDS) {
        if (path.toLowerCase().includes(keep)) {
          const keepWords = keep.split('-');
          if (keepWords.includes(word)) {
            return false;
          }
        }
      }
      if (!isStopWord(word)) return false;
      const asName = wholeSegments.get(word) ?? 0;
      if (asName > 0) wholeSegments.set(word, asName - 1);
      return asName === 0;
    });

    const stopWordRatio = words.length > 0 ? stopWords.length / words.length : 0;

    // Generate suggestions
    const suggestions: string[] = [];
    if (stopWords.length > 0) {
      // The same address without its stop words: the folders stay, and a
      // segment made of nothing else (/about) keeps its name
      const shorter = segments.map((segment) => {
        const [, name, extension] = /^(.*?)(\.[^.]+)?$/.exec(segment)!;
        const kept = name.split(/[-_]/).filter((word) => word.length > 0 && !isStopWord(lowerCaseAddress(word)));
        return kept.length > 0 ? lowerCaseAddress(kept.join('-')) + (extension ?? '') : segment;
      });
      const suggestion = `/${shorter.join('/')}`;
      if (suggestion !== lowerCaseAddress(path).replace(/\/$/, '')) suggestions.push(`Consider: ${suggestion}`);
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
        'URL contains no stop words',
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
      `URL contains ${analysis.stopWords.length} stop words (${analysis.stopWords.join(', ')}): ${Math.round(analysis.stopWordRatio * 100)}% of slug`,
      details
    );
  },
});
