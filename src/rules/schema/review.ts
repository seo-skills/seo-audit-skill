import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { markupItems } from './markup-items.js';
import { extractJsonLdScripts, extractTypedItems, hasField, type TypedItem } from './utils.js';

/** The Review objects that are the `review` of another typed item */
function nestedReviews(items: TypedItem[]): Set<unknown> {
  const nested = new Set<unknown>();
  for (const item of items) {
    for (const key of ['review', 'reviews']) {
      const value = item.data[key];
      for (const review of Array.isArray(value) ? value : [value]) if (review) nested.add(review);
    }
  }
  return nested;
}

/**
 * Rule: Review Schema
 *
 * Validates Review and AggregateRating schema for star ratings in search results.
 */
export const structuredDataReviewRule = defineRule({
  id: 'schema-review',
  name: 'Review Schema',
  description: 'Validates Review and AggregateRating schema for star ratings',
  category: 'schema',
  weight: 10,
  run: (context: AuditContext) => {
    const { $ } = context;
    const inJsonLd = extractJsonLdScripts($).flatMap((script) => extractTypedItems(script));
    const isRated = (item: TypedItem) => item.type === 'Review' || item.type === 'AggregateRating';
    // JSON-LD speaks first, as in `findItemsByType`
    const items = inJsonLd.some(isRated) ? inJsonLd : markupItems($, baseUrlOf(context));
    const reviews = items.filter((item) => item.type === 'Review');
    const aggregateRatings = items.filter((item) => item.type === 'AggregateRating');

    if (reviews.length === 0 && aggregateRatings.length === 0) {
      return pass('schema-review', 'No Review/AggregateRating schema found (not required)', {
        found: false,
      });
    }

    const issues: string[] = [];
    const warnings: string[] = [];
    // A review written inside the thing it reviews needs no itemReviewed: the
    // parent is the item (Google Search Central, "Review snippet")
    const nested = nestedReviews(items);

    // Validate Reviews
    for (const review of reviews) {
      if (!hasField(review, 'itemReviewed') && !nested.has(review.data)) {
        issues.push('Review missing itemReviewed');
      }
      if (!hasField(review, 'author')) {
        issues.push('Review missing author');
      }
      if (!hasField(review, 'reviewRating')) {
        warnings.push('Review should include reviewRating');
      } else {
        const rating = review.data.reviewRating as Record<string, unknown>;
        if (typeof rating === 'object' && rating !== null && !rating.ratingValue) {
          issues.push('reviewRating missing ratingValue');
        }
      }
    }

    // Validate AggregateRatings
    for (const agg of aggregateRatings) {
      if (!hasField(agg, 'ratingValue')) {
        issues.push('AggregateRating missing ratingValue');
      }
      if (!hasField(agg, 'reviewCount') && !hasField(agg, 'ratingCount')) {
        issues.push('AggregateRating should have reviewCount or ratingCount');
      }
    }

    if (issues.length > 0) {
      return fail('schema-review', issues.slice(0, 3).join('; '), {
        reviewCount: reviews.length,
        aggregateRatingCount: aggregateRatings.length,
        issues,
        warnings,
      });
    }

    if (warnings.length > 0) {
      return warn('schema-review', 'Review schema valid with suggestions', {
        reviewCount: reviews.length,
        aggregateRatingCount: aggregateRatings.length,
        warnings,
      });
    }

    return pass('schema-review', 'Review/Rating schema properly configured', {
      reviewCount: reviews.length,
      aggregateRatingCount: aggregateRatings.length,
    });
  },
});
