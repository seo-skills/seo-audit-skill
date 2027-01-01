import type { CheerioAPI } from 'cheerio';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { dateProblems, findItemsByType, getMissingFields, hasField, isReference, wholeNode, type MarkupPage, type TypedItem } from './utils.js';
import { every } from '../count.js';

const ARTICLE_TYPES = [
  'Article',
  'NewsArticle',
  'BlogPosting',
  'TechArticle',
  'ScholarlyArticle',
];
// Google Search Central, "Article structured data": "There are no required
// properties; instead, add the properties that apply to your content", with
// these recommended
const RECOMMENDED = ['headline', 'author', 'datePublished', 'dateModified', 'image'];

/** Properties that name an article's version in another language */
const TRANSLATION_KEYS = new Set(['workTranslation', 'translationOfWork']);

/** An address to compare: without its fragment and its closing slash */
function pageKey(address: string, base: string): string | undefined {
  if (!URL.canParse(address, base)) return undefined;
  const url = new URL(address, base);
  return `${url.host}${url.pathname.replace(/\/$/, '')}${url.search}`;
}

/** Whether an item's address is a place on a page (`/guide/#pricing`): a section of the article, which has no date or author of its own */
function isSection(article: TypedItem): boolean {
  const { url } = article.data;
  return typeof url === 'string' && /#./.test(url);
}

/**
 * Whether an item only names an article of another page: an entry of a list,
 * a translation, a section, a bare reference. That article's own page carries its dates
 * and its image.
 */
function isOfAnotherPage(article: TypedItem, context: MarkupPage): boolean {
  if (isReference(article)) return true;
  if (!article.within) return false;
  // What the page is about, whatever address it gives
  if (article.within.key === 'mainEntity') return false;
  if (TRANSLATION_KEYS.has(article.within.key)) return true;
  if (article.within.key === 'hasPart' && isSection(article)) return true;
  const address = [article.data['url'], article.data['@id']].find((value) => typeof value === 'string' && value !== '' && !value.startsWith('_:'));
  if (typeof address !== 'string') return false;
  const base = baseUrlOf(context);
  const named = pageKey(address, base);
  return named !== undefined && named !== pageKey(finalUrlOf(context), base) && named !== pageKey(context.url, base);
}

/** Whether an author is described and not named. One given by `@id` alone may be described on a page of its own */
function isNameless($: CheerioAPI, author: unknown): boolean {
  if (typeof author !== 'object' || author === null || !('@type' in author)) return false;
  return !hasField(wholeNode($, { type: '', data: author as Record<string, unknown>, fields: [] }), 'name');
}

/**
 * Rule: Validate Article schema structured data
 *
 * Checks for proper implementation of Article-type schemas including:
 * - Recommended fields: headline, author, datePublished, dateModified, image
 * - Author format: should be Person/Organization object with a name, not plain string
 * - Dates: written as ISO 8601
 */
export const structuredDataArticleRule = defineRule({
  id: 'schema-article',
  name: 'Article Schema',
  description:
    'Validates Article, NewsArticle, BlogPosting, TechArticle, and ScholarlyArticle schemas for recommended fields',
  category: 'schema',
  weight: 12,
  run: async (context: AuditContext) => {
    const items = findItemsByType(context, ARTICLE_TYPES);
    // A node with two of these types is one article
    const found = items.filter((item, i) => items.findIndex((other) => other.data === item.data) === i);
    const articles = found.filter((article) => !isOfAnotherPage(article, context));

    if (articles.length === 0 && found.length > 0) {
      return pass('schema-article', 'The Article schema here only names articles of other pages', { articlesFound: 0, articlesNamed: found.length });
    }

    if (articles.length === 0) {
      return pass(
        'schema-article',
        'No Article schema found (not required)',
        { articlesFound: 0 }
      );
    }

    const warnings: string[] = [];

    for (const article of articles) {
      const articleType = article.type;

      // Check if author is a string instead of Person/Organization object
      if (hasField(article, 'author')) {
        const author = article.data.author;
        if (typeof author === 'string') {
          warnings.push(
            `${articleType}: author should be a Person or Organization object, not a plain string`
          );
        }
        // Google, "Article structured data": author.name is "The name of the author"
        if ([author].flat().some((one) => isNameless(context.$, one))) warnings.push(`${articleType}: author has no name (add "name" to it)`);
      }

      // Check recommended fields
      const missingRecommended = getMissingFields(article, RECOMMENDED);
      if (missingRecommended.length > 0) {
        warnings.push(
          `${articleType}: missing recommended fields: ${missingRecommended.join(', ')}`
        );
      }
    }

    const ownArticles = (page: MarkupPage) => findItemsByType(page, ARTICLE_TYPES).filter((article) => !isOfAnotherPage(article, page));
    warnings.push(...dateProblems(context, ['datePublished', 'dateModified'], ownArticles));

    if (warnings.length > 0) {
      return warn(
        'schema-article',
        `Article schema has warnings: ${warnings.join('; ')}`,
        {
          articlesFound: articles.length,
          warnings,
        }
      );
    }

    return pass(
      'schema-article',
      `${every(articles.length, 'Article schema')} ${articles.length === 1 ? 'has its' : 'have their'} recommended fields`,
      {
        articlesFound: articles.length,
        articleTypes: items.filter((item) => articles.some((a) => a.data === item.data)).map((item) => item.type),
      }
    );
  },
});
