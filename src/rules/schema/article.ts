import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { findItemsByType, getMissingFields, hasField } from './utils.js';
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

/**
 * Rule: Validate Article schema structured data
 *
 * Checks for proper implementation of Article-type schemas including:
 * - Recommended fields: headline, author, datePublished, dateModified, image
 * - Author format: should be Person/Organization object, not plain string
 */
export const structuredDataArticleRule = defineRule({
  id: 'schema-article',
  name: 'Article Schema',
  description:
    'Validates Article, NewsArticle, BlogPosting, TechArticle, and ScholarlyArticle schemas for recommended fields',
  category: 'schema',
  weight: 12,
  run: async (context: AuditContext) => {
    const articles = findItemsByType(context, ARTICLE_TYPES);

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
      }

      // Check recommended fields
      const missingRecommended = getMissingFields(article, RECOMMENDED);
      if (missingRecommended.length > 0) {
        warnings.push(
          `${articleType}: missing recommended fields: ${missingRecommended.join(', ')}`
        );
      }
    }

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
        articleTypes: articles.map((a) => a.type),
      }
    );
  },
});
