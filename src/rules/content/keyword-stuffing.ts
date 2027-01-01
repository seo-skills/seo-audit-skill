import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { whyNotInSearch } from '../../pages/shown-instead.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import {
  BLOCK,
  nonContentElements,
  stripUrls,
  tokenize,
  getWordFrequency,
  extractMainContent,
  notEnglishBecause,
  readsAsEnglish,
  declaredLanguage,
} from './utils/text-extractor.js';
import { listsOtherPages, teaserCards } from './page-kind.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { siteName } from '../../shared/site-name.js';
import { extractJsonLdScripts, extractTypedItems } from '../schema/utils.js';
import { getKeywordWords } from './utils/stopwords.js';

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

/** What is no running text, whatever its length: a list, a table, a heading, a label, a form, code */
const NOT_WRITING = new Set('li dl table h1 h2 h3 h4 h5 h6 button label form select textarea pre code samp kbd time nav script style noscript iframe template'.split(' '));

/** A number that is a word of its own: "5.49", not "town5" */
const FIGURE = /(?<![\p{L}\d])\d+(?:[.,]\d+)*(?![\p{L}\d])/gu;

/** A block this long is text, a shorter one a label */
export const TEXT_BLOCK_WORDS = 15;

/**
 * What the page writes: every line of a sentence or more, in a paragraph or
 * straight in its box, outside lists, tables and the cards of other pages.
 * Repetition is a matter of writing: a list of sizes, a label on each of 40
 * products and the names of 30 guides repeat a word and say nothing of how the
 * text reads.
 *
 * @param listing - Whether the page lists others, whose first lines stand in
 *   `<article>`s and beside one linked heading each
 */
function runningText($: CheerioAPI, cards: ReadonlySet<Element>, listing: boolean): string {
  // What a glossary keeps hidden beside every use of a term, for a reader to open
  const described = new Set($('[aria-describedby]').toArray().flatMap((el) => ($(el).attr('aria-describedby') ?? '').split(/\s+/)));
  const chrome = nonContentElements($);
  const leftOut = (el: Element): boolean =>
    NOT_WRITING.has(el.name) || chrome.has(el) || cards.has(el) || el.attribs.role === 'table' || (listing && el.name === 'article') || ('hidden' in el.attribs && described.has(el.attribs.id));
  const linkedHeadings = new Map<Element, number>();
  const isBesideOne = (el: Element): boolean => {
    const box = el.parent as Element | null;
    if (!box) return false;
    let count = linkedHeadings.get(box);
    if (count === undefined) linkedHeadings.set(box, (count = $(box).find('h2 a, h3 a, h4 a, a h2, a h3, a h4').length));
    return count === 1;
  };

  const lines: string[] = [];
  // A sentence with a figure that comes back with this or another one is a
  // template's: the note under each of 60 prices is written once
  const withFigures = new Set<string>();
  let line = '';
  let linked = '';
  const end = (block: Element): void => {
    const words = tokenize(line).length;
    // More links than text: a picture with the names of the products on it. A paragraph may quote a long title, and is a card when all of it is one link
    if (words >= TEXT_BLOCK_WORDS && tokenize(linked).length < (block.name === 'p' ? words : words / 2) && !(listing && isBesideOne(block))) {
      const same = line.replace(FIGURE, ' ').replace(/\s+/g, ' ').trim();
      const hasFigure = same !== line.replace(/\s+/g, ' ').trim();
      if (!hasFigure || !withFigures.has(same)) lines.push(line);
      if (hasFigure) withFigures.add(same);
    }
    line = linked = '';
  };
  const walk = (parent: Element, block: Element, inLink: boolean): void => {
    for (const node of parent.children) {
      if (node.type === 'text') {
        line += node.data;
        if (inLink) linked += node.data;
      } else if ('attribs' in node) {
        const isBlock = BLOCK.has(node.name) && node.name !== 'br';
        if (isBlock) end(block);
        if (!leftOut(node)) walk(node, isBlock ? node : block, inLink || node.name === 'a');
        if (isBlock) end(node);
        else if (node.name === 'br' || NOT_WRITING.has(node.name)) line += ' ';
      }
    }
  };
  for (const body of $('body').toArray()) {
    walk(body, body, false);
    end(body);
  }
  return lines.join('\n');
}

/** "Email:" before each address in a list of offices. A word before it may stand close: "+1 555 010 24Email:" */
const CONTACT_LABEL = /(?<!\p{L})(?:e-?mail|tel|telephone|phone|mobile|fax)\s*:/giu;

/** An entity that was escaped twice and stands in the text as `&amp;nbsp;` */
const ENTITY = /&?\b(?:amp|nbsp|lt|gt|quot|apos|#\d{2,5});/gi;

/** Nodes of the page's data that name a site, a company or a product */
const NAMED_TYPE = /^(?:WebSite|Brand|Product|ProductGroup|SoftwareApplication|WebApplication|MobileApplication|Corporation|LocalBusiness|\w*Organization)$/;

/** The words of the names the page gives its site, its company and its products: there is no other word to use for them */
function wordsOfNames($: CheerioAPI, url: string): Set<string> {
  const names = $('meta[property="og:site_name" i], meta[name="application-name" i]').toArray().map((el) => $(el).attr('content') ?? '');
  for (const { type, data } of extractJsonLdScripts($).flatMap((script) => extractTypedItems(script))) {
    if (typeof type === 'string' && NAMED_TYPE.test(type) && typeof data.name === 'string') names.push(data.name);
  }
  names.push((siteName(new URL(url).hostname) ?? '').replace(/-/g, ' '));
  return new Set(names.filter((name) => tokenize(name).length <= MAX_NAME_WORDS).flatMap((name) => tokenize(name)));
}

/** A longer "name" is a headline */
const MAX_NAME_WORDS = 6;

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
  description: 'Flags running text that repeats one term far more than natural writing would',
  category: 'content',
  weight: 5,
  run: async (context: AuditContext) => {
    const { $ } = context;

    // Running text without URLs, whose domains tokenize into fragments like
    // "com", and without the date and length a listing prints under each post.
    // A list of guides to CSS says CSS in each title: there, only what is
    // written about the list is read
    const url = finalUrlOf(context);
    const listing = listsOtherPages($, url, true);
    const wordsIn = (text: string): string[] => tokenize(stripUrls(text.replace(ENTITY, ' ').replace(CONTACT_LABEL, ' ')).replace(DATE_LINE, ' ').replace(DURATION, ' '));
    const allWords = wordsIn(runningText($, teaserCards($, url), listing));

    // The stopword list and the density thresholds are English: on another
    // language, its everyday words would read as stuffing (issue #17). The whole
    // page tells the language: its running text may be a line or two
    const pageWords = wordsIn(extractMainContent($));
    if (!readsAsEnglish($, allWords) || !readsAsEnglish($, pageWords)) {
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
          : `Too little running text for keyword analysis (${contentWords.length} content words)`,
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

    const frequency = getWordFrequency(contentWords);
    // A few sentences between code samples say the name of the function often. A
    // page is stuffed when the whole of it repeats the word as well; that of a
    // list repeats the names of what it lists
    const whole = listing ? contentWords : contentWordsOf(pageWords);
    const inWhole = listing ? frequency : getWordFrequency(whole);
    const names = wordsOfNames($, url);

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
      if (count < MIN_OCCURRENCES || names.has(word)) continue;

      const density = parseFloat(((count / contentWords.length) * 100).toFixed(2));
      const ofWhole = ((inWhole.get(word) ?? 0) / whole.length) * 100;
      const threshold =
        isSubject(word) ? TOPIC_DENSITY_ALLOWANCE : WARN_DENSITY;

      if (Math.min(density, ofWhole) >= SEVERE_DENSITY) {
        severelyOverusedWords.push({ word, count, density });
      } else if (Math.min(density, ofWhole) >= threshold) {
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
