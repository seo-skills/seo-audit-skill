import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { whyNotInSearch } from '../../pages/shown-instead.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import {
  inMainContent,
  isLinkList,
  mainContentWithout,
  nonContentElements,
  stripUrls,
  tokenize,
  writtenText,
  getWordFrequency,
  notEnglishBecause,
  readsAsEnglish,
  declaredLanguage,
} from './utils/text-extractor.js';
import { listsOtherPages, teaserCards } from './page-kind.js';
import { baseUrlOf, finalUrlOf, UrlFilter } from '../../crawler/url-filter.js';
import { getKeywordWords } from './utils/stopwords.js';
import { nodesAbove, nodesWithin, withDescendants } from './utils/nesting.js';

/**
 * Keyword density thresholds
 *
 * Term density is a noisy metric and was previously calibrated far too
 * aggressively, flagging ordinary prose as manipulation. The constants below
 * are deliberately conservative: this rule should only speak up when repetition
 * is extreme enough that a human reader would also notice it.
 */
const WARN_DENSITY = 4; // Percentage - unusual for a non-topical term
const SEVERE_DENSITY = 10; // Percentage - excessive for any term, topic included
const TOPIC_DENSITY_ALLOWANCE = 8; // The page's primary subject gets more headroom

/**
 * A term must appear at least this many times before density means anything.
 *
 * This is the single most important guard. Density alone is unstable on short
 * pages: a word used 3 times in 54 content words is 5.6%, which looks identical
 * to deliberate stuffing but is just ordinary writing.
 */
const MIN_OCCURRENCES = 5;

/**
 * Minimum *content* words (post-stopword) required to run the analysis.
 *
 * Gating on raw token count was the original defect: roughly half of English
 * prose is stopwords, so a page clearing a 100-raw-word gate was scored against
 * a sample of ~50 — small enough that arithmetic alone produced failures.
 */
const MIN_CONTENT_WORDS = 200;

const WARN_COUNT = 3; // Number of over-threshold terms needed to warn
const MIN_WORD_LENGTH = 3; // Ignore very short words

/** "Published Oct 3, 2026", "Updated 3 October 2026" */
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
const DATE_LINE = new RegExp(
  `(?:\\b(?:published|updated|posted|modified)(?:\\s+on)?\\s*:?\\s*)?\\b(?:${MONTH}\\s+\\d{1,2}|\\d{1,2}\\s+${MONTH}),?\\s+\\d{4}\\b`,
  'gi'
);

/** "52 min", "12 min read": the length a list prints under each video or post */
const DURATION = /(?<!\d)\d+\s*(?:-\s*)?(?:min(?:ute)?s?|sec(?:ond)?s?|hrs?|hours?)\b(?:\s+(?:read|watch))?/gi;

/** Code repeats its own names: `100px`, `width`, `color-mix()` */
const NOT_WRITING = 'table, [role="table"], time, pre, code, samp, kbd, select, textarea';

/** A label is short: "Price", "Add to compare" */
const MAX_LABEL_CHARS = 60;

/** Text to compare: "4.5 out of 5 stars" and "3 out of 5 stars" are one label */
const wording = (text: string): string => text.replace(/\d+(?:[.,]\d+)*/g, '0').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The labels a template prints on every card, all but the first: "Price",
 * "Review", "Compare" on each of 40 products are one choice of words, not 40.
 *
 * Only a label is left out, a short text beside other text in its box. A list
 * item or a paragraph that says nothing but the repeated words is counted each time.
 */
function repeatedLabels($: CheerioAPI, base: string): Set<AnyNode> {
  const dropped = nonContentElements($);
  const byText = new Map<string, AnyNode[]>();
  $('body span, body div, body button, body a, body strong, body b, body em, body small').each((_, el) => {
    if (el.children.length !== 1 || el.children[0].type !== 'text' || dropped.has(el)) return;
    const text = wording(el.children[0].data);
    // "52 min" goes with the word after it ("watch"), below
    if (!text || text.length > MAX_LABEL_CHARS || text.replace(DURATION, '').trim() === '') return;
    const same = byText.get(text);
    if (same) same.push(el);
    else byText.set(text, [el]);
  });

  const labels = new Set<AnyNode>();
  for (const [text, elements] of byText) {
    if (elements.length < 3) continue;
    for (const el of elements.slice(1)) {
      let box: AnyNode = el;
      while (box.parent && 'name' in box && !/^(?:li|p|td|dd|h[1-6])$/.test(box.name) && wording($(box).text()) === text) box = box.parent as AnyNode;
      // Three lines in a row that say the same are written so, whatever stands around them
      const alike = $(box).children().toArray().filter((child) => wording($(child).text()) === text).length;
      if (alike < 3 && wording($(box).text()) !== text) labels.add(el);
    }
  }
  for (const el of repeatedLinkTexts($, dropped, base)) labels.add(el);
  return labels;
}

/**
 * The links and buttons that say the same and lead to different pages, all but
 * the first: "Read story" under each of 40 stories, in a paragraph or not. The
 * same words that lead to one address again and again are counted each time.
 */
function repeatedLinkTexts($: CheerioAPI, dropped: ReadonlySet<AnyNode>, base: string): Element[] {
  // `/stories#p1` and `/stories?utm_content=2` are one page, as in a crawl
  const pages = new UrlFilter();
  const pageOf = ({ attribs: { href = '' } }: Element): string => (/^https?:/i.test(URL.canParse(href, base) ? new URL(href, base).href : '') ? pages.normalizeUrl(new URL(href, base).href) : '');
  const byText = new Map<string, Element[]>();
  for (const el of $('body a[href], body button').toArray()) {
    const text = wording($(el).text());
    if (!text || text.length > MAX_LABEL_CHARS || dropped.has(el)) continue;
    const same = byText.get(text);
    if (same) same.push(el);
    else byText.set(text, [el]);
  }
  return [...byText.values()].filter((links) => new Set(links.map(pageOf)).size >= 3).flatMap((links) => links.slice(1));
}

/**
 * The hidden explanations a glossary writes beside every use of a term, all but
 * the first: a reader opens one at a time. Any other text kept under `hidden` counts.
 */
function repeatedDescriptions($: CheerioAPI): Element[] {
  const described = new Set($('[aria-describedby]').toArray().flatMap((el) => ($(el).attr('aria-describedby') ?? '').split(/\s+/)));
  const seen = new Set<string>();
  return ($('[hidden][id]').toArray() as Element[]).filter((el) => {
    if (!described.has(el.attribs.id)) return false;
    const text = wording($(el).text());
    if (seen.has(text)) return true;
    seen.add(text);
    return false;
  });
}

/** A block this long is text, a shorter one a label */
export const TEXT_BLOCK_WORDS = 15;

/** The text of a listing outside its cards: the paragraphs a shop writes under its products */
function textAboutTheList($: CheerioAPI, cards: ReadonlySet<Element>): string {
  const holdsBlocks = nodesAbove($, 'p, div, ul, ol, table, section, article, h1, h2, h3, h4');
  const besides = nodesWithin($, 'a, li, article, table');
  const inCards = withDescendants(cards);
  const headings = new Map<AnyNode | null, number>();
  const linkedHeadingsBeside = (el: Element): number => {
    let count = headings.get(el.parent);
    if (count === undefined) headings.set(el.parent, (count = $(el).parent().find('h2 a, h3 a, h4 a, a h2, a h3, a h4').length));
    return count;
  };
  return $('p, div, section')
    .toArray()
    .filter((el) => (el.name === 'p' || !holdsBlocks.has(el)) && !besides.has(el) && !inCards.has(el) && inMainContent($, el))
    // Beside one linked heading stand the first lines of the page it leads to
    .filter((el) => linkedHeadingsBeside(el) !== 1)
    .map((el) => ({ el, text: writtenText($, el) }))
    .filter(({ text }) => tokenize(text).length >= TEXT_BLOCK_WORDS)
    // A picture with the names of the products on it, each a link
    .filter(({ el, text }) => el.name === 'p' || tokenize($(el).find('a').toArray().map((link) => writtenText($, link)).join(' ')).length < tokenize(text).length / 2)
    .map(({ text }) => text)
    .join('\n');
}

/** Lists of links to other pages: "Slogan Generator", "Name Generator" are those pages' names, not this one's writing */
function linkLists($: CheerioAPI): Element[] {
  return $('ul, ol').toArray().filter((el) => $(el).find('a[href]').length >= FEW_LINKS && isLinkList($, el));
}

/** A list with fewer links than this may be part of the text */
const FEW_LINKS = 3;

interface OverusedWord {
  word: string;
  count: number;
  density: number;
}

/**
 * Rule: Detect excessive keyword repetition in content
 *
 * Keyword stuffing is the practice of loading a webpage with keywords
 * in an attempt to manipulate search rankings. Search engines penalize this.
 *
 * This rule never returns `fail`. Term density cannot reliably distinguish
 * manipulation from a page that is simply about its topic, so its strongest
 * verdict is a warning that invites a human to look.
 */
export const keywordStuffingRule = defineRule({
  id: 'content-keyword-stuffing',
  name: 'Keyword Stuffing',
  description: 'Flags body text that repeats one term far more than natural writing would',
  category: 'content',
  weight: 5,
  run: async (context: AuditContext) => {
    const { $ } = context;

    // Main content without URLs, whose domains tokenize into fragments like
    // "com"; without tables, where every ticked cell repeats "Included";
    // without code; without the labels each card repeats and the titles of
    // other pages, a list of yearly reports with one name; and without the
    // date and length a listing prints under each post
    // A list of guides to CSS says CSS in each title: there, only what is
    // written about the list is read
    const listing = listsOtherPages($, finalUrlOf(context), true);
    const cards = teaserCards($, finalUrlOf(context));
    const plain = (text: string): string => stripUrls(text).replace(DATE_LINE, ' ').replace(DURATION, ' ');
    const besides = listing ? [] : [...repeatedLabels($, baseUrlOf(context)), ...repeatedDescriptions($), ...cards];
    const allWords = tokenize(plain(listing ? textAboutTheList($, cards) : mainContentWithout($, NOT_WRITING, besides)));

    // The stopword list and the density thresholds are English: on another
    // language, its everyday words would read as stuffing (issue #17)
    if (!readsAsEnglish($, allWords)) {
      const lang = declaredLanguage($);
      return notMeasured(
        'content-keyword-stuffing',
        `Keyword density not measured: its stopword list and thresholds are calibrated for English, and ${notEnglishBecause($)}`,
        { wordCount: allWords.length, language: lang },
        'unsupported'
      );
    }

    // Density is measured against content words, so the sample-size guard has
    // to be measured against content words too.
    const contentWordsOf = (words: string[]): string[] =>
      getKeywordWords(words, MIN_WORD_LENGTH).filter((word) => /\p{L}/u.test(word) && word !== 'published' && word !== 'updated');
    const contentWords = contentWordsOf(allWords);

    if (contentWords.length < MIN_CONTENT_WORDS) {
      return pass(
        'content-keyword-stuffing',
        listing
          ? `The page lists other pages, and the text about the list is too short for keyword analysis (${contentWords.length} content words)`
          : `Content too short for keyword analysis (${contentWords.length} content words)`,
        {
          totalWords: allWords.length,
          contentWords: contentWords.length,
          skipped: true,
          reason:
            `Minimum ${MIN_CONTENT_WORDS} content words required. Below this, keyword ` +
            `density is dominated by sample size rather than by word choice.`,
        }
      );
    }

    // The names of the pages a list links to are part of this page's length, but
    // "Slogan Generator", "Quiz Generator" repeat nothing the page says itself
    const lists = listing ? [] : linkLists($);
    const frequency = getWordFrequency(
      lists.length === 0 ? contentWords : contentWordsOf(tokenize(plain(mainContentWithout($, NOT_WRITING, [...besides, ...lists]))))
    );

    // The most frequent content word is, on almost any real page, the subject
    // of the page rather than an attempt to game rankings. A video platform
    // saying "video" is describing itself, not stuffing.
    let topicTerm = '';
    let topicCount = 0;
    for (const [word, count] of frequency.entries()) {
      if (count > topicCount) {
        topicTerm = word;
        topicCount = count;
      }
    }

    // So are the other words of its title and headline: a page on "error correction codes" has three
    const subject = new Set([topicTerm, ...contentWordsOf(tokenize(`${$('title').first().text()} ${$('h1').first().text()}`))]);
    // "forms" in the title is the "form" of the text
    const isSubject = (word: string): boolean => subject.has(word) || subject.has(`${word}s`) || (word.endsWith('s') && subject.has(word.slice(0, -1)));

    const overusedWords: OverusedWord[] = [];
    const severelyOverusedWords: OverusedWord[] = [];

    for (const [word, count] of frequency.entries()) {
      // Absolute floor first: repetition has to be sustained, not incidental.
      if (count < MIN_OCCURRENCES) continue;

      const density = parseFloat(((count / contentWords.length) * 100).toFixed(2));
      const threshold =
        isSubject(word) ? TOPIC_DENSITY_ALLOWANCE : WARN_DENSITY;

      if (density >= SEVERE_DENSITY) {
        severelyOverusedWords.push({ word, count, density });
      } else if (density >= threshold) {
        overusedWords.push({ word, count, density });
      }
    }

    overusedWords.sort((a, b) => b.density - a.density);
    severelyOverusedWords.sort((a, b) => b.density - a.density);

    const hidden = overusedWords.length + severelyOverusedWords.length > 0 ? whyNotInSearch(context) : undefined;
    if (hidden) {
      return notMeasured('content-keyword-stuffing', `Not judged: ${hidden}, so repeated words are not weighed in search`, { contentWords: contentWords.length }, 'not-applicable');
    }

    const details = {
      totalWords: allWords.length,
      contentWords: contentWords.length,
      topicTerm,
      topicTermCount: topicCount,
      thresholds: {
        warnDensity: WARN_DENSITY,
        severeDensity: SEVERE_DENSITY,
        topicTermAllowance: TOPIC_DENSITY_ALLOWANCE,
        minOccurrences: MIN_OCCURRENCES,
      },
      overusedWords: overusedWords.slice(0, 10),
      severelyOverusedWords,
      note:
        `"${topicTerm}" is treated as this page's primary topic; it and the words of the title and H1 are allowed up to ` +
        `${TOPIC_DENSITY_ALLOWANCE}% density before being flagged.`,
    };

    if (severelyOverusedWords.length > 0) {
      const worst = severelyOverusedWords[0];
      return warn(
        'content-keyword-stuffing',
        `Very high keyword density: "${worst.word}" appears ${worst.count} times, ${worst.density}% of the ${contentWords.length} words that carry meaning`,
        {
          ...details,
          topOffenders: severelyOverusedWords.slice(0, 3),
          impact:
            `Density above ${SEVERE_DENSITY}% is high enough that the repetition is ` +
            `likely noticeable to readers. Verify it reads naturally before acting.`,
          recommendation:
            'Read the affected passages aloud. If the repetition sounds forced, vary the wording with synonyms and related terms. If it reads naturally, no change is needed.',
        }
      );
    }

    if (overusedWords.length >= WARN_COUNT) {
      return warn(
        'content-keyword-stuffing',
        `${overusedWords.length} terms are each more than ${WARN_DENSITY}% of the ${contentWords.length} words that carry meaning`,
        {
          ...details,
          topOffenders: overusedWords.slice(0, 3),
          impact:
            'Several terms repeat more than usual. This is often legitimate for a focused page, so treat it as a prompt to review rather than a defect.',
          recommendation:
            'Check whether the flagged terms read naturally in context. Vary the wording only where the repetition feels mechanical.',
        }
      );
    }

    return pass('content-keyword-stuffing', 'No keyword stuffing detected', {
      ...details,
      note: `Keyword density is within acceptable limits. ${details.note}`,
    });
  },
});
