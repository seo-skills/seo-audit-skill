import type { CheerioAPI } from 'cheerio';
import { isArticlePage, readsAsArticle } from '../content/page-kind.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import type { Element } from 'domhandler';
import { canNameAuthor, showsCustomerReviews } from './page-elements.js';
import { resolveNode } from '../schema/utils.js';
import { bodyText } from '../content/utils/visible-text.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';

/** A credit to a named group, as documentation writes it: "Last modified by MDN contributors" */
const GROUP_BYLINE = /\b[Bb]y\s+(?:the\s+)?(?:\p{Lu}[\p{L}\p{N}.&'\u2019-]*\s+){1,4}[Cc]ontributors\b/u;

/** The line a news page prints under its title: "Posted on 2026-11-19 by the Example Group" */
const POSTED_BY = /^(?:posted|published|written)\s+(?:on\s+\S.{2,40}?\s+)?by\s+\S/i;
const POSTED_BY_MAX = 150;
/** How many elements after the H1 that line is looked for in */
const NEAR_H1 = 3;

/** Two to four words that begin with a capital: "Jane van Doe" */
const NAME = /\p{Lu}[\p{L}'\u2019.-]*(?:\s+(?:v[ao]n|de[rnl]?|da|di|la|le|el|bin|al)){0,2}(?:\s+\p{Lu}[\p{L}'\u2019.-]+){1,3}/u;
/** A name with its account right after it: "Jane Doe · @janedoe" */
const NAME_AND_HANDLE = new RegExp(`^${NAME.source}\\s*[·•|,–—-]?\\s*@\\s?[\\w.-]+`, 'u');
/** A paragraph of this many words is the article's text, and the byline is over */
const PROSE_WORDS = 30;
/** The label of a list of facts beside an article */
const AUTHOR_LABEL = /^(?:authors?|written\s+by|yazar(?:lar)?|autor(?:en|es)?|auteurs?|autori?)\s*:?$/i;

const plain = (text: string): string => text.replace(/\s+/g, ' ').trim();

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What stands between an H1 and the text of the article, or its next heading */
function underTitle($: CheerioAPI): Element[] {
  const found: Element[] = [];
  let under = false;
  for (const el of $('body *').toArray()) {
    if (el.type !== 'tag') continue;
    if (el.name === 'h1') under = true;
    else if (/^h[2-6]$/.test(el.name) || (el.name === 'p' && plain($(el).text()).split(' ').length >= PROSE_WORDS)) under = false;
    else if (under && $(el).closest('h1').length === 0) found.push(el);
  }
  return found.filter((el) => canNameAuthor($, el) && $(el).closest('nav, [role="navigation"], dialog, [role="dialog"]').length === 0);
}

/**
 * The writer a page shows under its H1 without calling it a byline: a link to
 * their page of posts, their name with their account, or their picture beside
 * their name. Or a fact it labels, wherever that stands ("Authors").
 */
function namedBesideTitle($: CheerioAPI): string | null {
  /** The text of the smallest box around an element that says more than it */
  const line = (el: Element): string => {
    for (let box = $(el).parent(), up = 0; up < NEAR_H1; box = box.parent(), up++) {
      const text = plain(box.text());
      if (text.length >= POSTED_BY_MAX) return '';
      if (text !== plain($(el).text())) return text;
    }
    return '';
  };

  for (const el of underTitle($)) {
    const text = plain($(el).text());
    if (el.name === 'a' && /\/authors?\/./i.test($(el).attr('href') ?? '') && text && text.length < POSTED_BY_MAX) return text;
    if (el.name === 'a' && /^@\s?[\w.-]+$/.test(text)) {
      // The name and the account may stand in boxes of their own
      const spaced = plain($(el).parent().text()) === text ? plain($(el).parent().parent().text()) : line(el);
      const named = NAME_AND_HANDLE.exec(spaced)?.[0];
      if (named) return named;
    }
    const alt = plain($(el).attr('alt') ?? '');
    // A card or a product is a picture with its name, too: a writer's comes with a date or a reading time
    if (el.name === 'img' && NAME.exec(alt)?.[0] === alt && $(el).closest('a').length === 0 && new RegExp(`^${escapeRegExp(alt)}\\D*\\d`).test(line(el))) return alt;
    if (el.name !== 'img' && /avatar/i.test($(el).attr('class') ?? '')) {
      const beside = line(el);
      if (NAME.test(beside)) return beside;
    }
  }
  for (const el of $('dt').toArray()) {
    const value = $(el).next('dd');
    if (AUTHOR_LABEL.test(plain($(el).text())) && value.children().length + plain(value.text()).length > 0) return plain($(el).text());
  }
  return null;
}

/** An entry of a list: a product, a card, a teaser */
const LISTED = 'li, td, [class*="product"], [class*="card"], [class*="teaser"], [itemtype*="Product"], [itemtype*="Book"]';

/**
 * Rule: Check for author byline (E-E-A-T signal)
 *
 * Checks for:
 * - Schema.org author in JSON-LD
 * - rel="author" link
 * - meta author tag
 * - Visible byline patterns, a group's ("by MDN contributors") included
 * - A "Posted on ... by ..." line right under the H1
 * - A name shown under the H1: linked, with an account, or beside its picture
 */
export const authorBylineRule = defineRule({
  id: 'eeat-author-byline',
  name: 'Author Bylines',
  description: 'Checks that articles name the person who wrote them',
  category: 'eeat',
  weight: 8,
  run: async (context: AuditContext) => {
    const { $ } = context;
    const signals: string[] = [];

    // 1. Check for Schema.org author in JSON-LD
    const jsonLdScripts = $('script[type="application/ld+json"]');
    let schemaAuthor: string | null = null;
    // Markup that names an author and does not parse names none to a search engine
    let brokenSchemaAuthor = false;

    jsonLdScripts.each((_, el) => {
      try {
        const content = $(el).html();
        if (content) {
          const data = JSON.parse(content);
          // Check for author property (could be nested or in @graph)
          const checkAuthor = (obj: unknown): string | null => {
            if (!obj || typeof obj !== 'object') return null;
            const record = obj as Record<string, unknown>;
            if (record.author) {
              if (typeof record.author === 'string') return record.author;
              // One author, or a list of them
              for (const author of [record.author].flat()) {
                if (typeof author === 'string') return author;
                const name = resolveNode($, author)?.name;
                if (typeof name === 'string' && name) return name;
              }
            }
            if (Array.isArray(record['@graph'])) {
              for (const item of record['@graph']) {
                const found = checkAuthor(item);
                if (found) return found;
              }
            }
            return null;
          };
          for (const item of [data].flat()) schemaAuthor ??= checkAuthor(item);
        }
      } catch {
        brokenSchemaAuthor ||= /"author"\s*:/.test($(el).html() ?? '');
      }
    });

    if (schemaAuthor) {
      signals.push(`Schema.org author: "${schemaAuthor}"`);
    }

    // 2. Check for rel="author" link
    const authorLink = $('a[rel="author"]').filter((_, el) => canNameAuthor($, el)).first();
    if (authorLink.length > 0) {
      const authorName = authorLink.text().trim() || authorLink.attr('href');
      signals.push(`rel="author" link: "${authorName}"`);
    }

    // 3. Check for meta author tag
    const metaAuthor = $('meta[name="author" i]').attr('content')?.trim();
    if (metaAuthor) {
      signals.push(`Meta author: "${metaAuthor}"`);
    }

    // 4. Check for common byline patterns
    const bylineSelectors = [
      '.author',
      '.byline',
      '.written-by',
      '.post-author',
      '.article-author',
      '[class*="author"]',
      '[class*="byline"]',
      '[rel="author"]',
      '[itemprop="author"]',
    ];

    // Length makes no article of a page that customers' reviews lengthen
    const pageUrl = finalUrlOf(context);
    const isArticle = isArticlePage($, pageUrl) || (!showsCustomerReviews($) && readsAsArticle($, pageUrl));
    for (const selector of bylineSelectors) {
      const named = $(selector).filter((_, el) => el.type === 'tag' && canNameAuthor($, el));
      // On a list, each name belongs to what it stands beside: a post, a quote
      if (!isArticle && named.length > 1) continue;
      // The one author a list of books names is that book's
      const element = named.filter((_, el) => isArticle || $(el).closest(LISTED).length === 0).first();
      if (element.length > 0) {
        const text = plain(element.text());
        if (text && text.length < POSTED_BY_MAX) {
          // Avoid grabbing large blocks
          signals.push(`Byline element (${selector}): "${text.substring(0, 50)}${text.length > 50 ? '...' : ''}"`);
          break; // Only report first byline found
        }
      }
    }

    // 5. A visible credit to a group of authors
    const group = bodyText($).match(GROUP_BYLINE)?.[0];
    if (group) signals.push(`Group byline: "${group.replace(/\s+/g, ' ')}"`);

    // 6. The line under the title
    const postedBy = $('h1')
      .first()
      .nextAll()
      .slice(0, NEAR_H1)
      .toArray()
      .filter((el) => canNameAuthor($, el))
      .map((el) => $(el).text().replace(/\s+/g, ' ').trim())
      .find((text) => text.length < POSTED_BY_MAX && POSTED_BY.test(text));
    if (postedBy) signals.push(`Line under the title: "${postedBy}"`);

    // 7. The name beside the title, on an article only: elsewhere it is somebody the page is about
    const beside = signals.length === 0 && isArticle ? namedBesideTitle($) : null;
    if (beside) signals.push(`Name beside the title: "${beside}"`);

    if (signals.length > 0) {
      return pass(
        'eeat-author-byline',
        `Author byline found (${signals.length} signal${signals.length > 1 ? 's' : ''})`,
        {
          signals,
          impact: 'A named author is one of the clearest E-E-A-T signals a page can give',
        }
      );
    }

    if (!isArticle) {
      return notMeasured('eeat-author-byline', 'Not an article, so it needs no byline', undefined, 'not-applicable');
    }

    if (brokenSchemaAuthor) {
      return warn('eeat-author-byline', "No author byline found; the page's JSON-LD has an author, but it does not parse", {
        signals: [],
        recommendation: 'Correct the syntax of the JSON-LD so that its author can be read, and show the name on the page',
        impact: 'Search engines skip a JSON-LD block that does not parse, and the page then names no author',
      });
    }

    return warn('eeat-author-byline', 'No author byline found', {
      signals: [],
      recommendation:
        'Add author attribution using Schema.org Person markup, meta author tag, or visible byline',
      impact:
        'Missing author info can negatively impact E-E-A-T signals, especially for YMYL content',
    });
  },
});
