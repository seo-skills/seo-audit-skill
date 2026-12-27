import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { findItemsByType, getMissingFields, hasField } from './utils.js';
import { every } from '../count.js';

const ARTICLE_TYPES = [
  'Article',
  'NewsArticle',
  'BlogPosting',
  'TechArticle',
  'ScholarlyArticle',
];
// Google requires no Article property and recommends these (Google Search
// Central, "Article structured data"); without a headline there is no article
const REQUIRED = ['headline'];
const RECOMMENDED = ['author', 'datePublished', 'dateModified', 'image'];

/**
 * Rule: Validate Article schema structured data
 *
 * Checks for proper implementation of Article-type schemas including:
 * - Required field: headline
 * - Recommended fields: author, datePublished, dateModified, image
 * - Author format: should be Person/Organization object, not plain string
 */
export const structuredDataArticleRule = defineRule({
  id: 'schema-article',
  name: 'Article Schema',
  description:
    'Validates Article, NewsArticle, BlogPosting, TechArticle, and ScholarlyArticle schemas for required and recommended fields',
  category: 'schema',
  weight: 12,
  run: async (context: AuditContext) => {
    const { $ } = context;

    const articles = findItemsByType($, ARTICLE_TYPES);

    if (articles.length === 0) {
      return pass(
        'schema-article',
        'No Article schema found (not required)',
        { articlesFound: 0 }
      );
    }

    const issues: string[] = [];
    const warnings: string[] = [];

    for (const article of articles) {
      const articleType = article.type;

      // Check required fields
      const missingRequired = getMissingFields(article, REQUIRED);
      if (missingRequired.length > 0) {
        issues.push(
          `${articleType}: missing required fields: ${missingRequired.join(', ')}`
        );
      }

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

    if (issues.length > 0) {
      return fail(
        'schema-article',
        `Article schema validation failed: ${issues.join('; ')}`,
        {
          articlesFound: articles.length,
          issues,
          warnings,
        }
      );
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
      `${every(articles.length, 'Article schema')} ${articles.length === 1 ? 'has its' : 'have their'} required fields`,
      {
        articlesFound: articles.length,
        articleTypes: articles.map((a) => a.type),
      }
    );
  },
});
