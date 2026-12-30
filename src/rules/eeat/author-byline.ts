import { isArticlePage, readsAsArticle } from '../content/page-kind.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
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
        // Invalid JSON, skip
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
        const text = element.text().trim();
        if (text && text.length < 100) {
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

    return warn('eeat-author-byline', 'No author byline found', {
      signals: [],
      recommendation:
        'Add author attribution using Schema.org Person markup, meta author tag, or visible byline',
      impact:
        'Missing author info can negatively impact E-E-A-T signals, especially for YMYL content',
    });
  },
});
