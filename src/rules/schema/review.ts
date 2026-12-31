import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { markupItems } from './markup-items.js';
import { dateProblems, extractJsonLdScripts, extractTypedItems, hasField, type MarkupPage, type TypedItem } from './utils.js';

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

const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;
const numberIn = (value: unknown): number | null => (PLAIN_NUMBER.test(String(value).trim()) ? Number(value) : null);

/**
 * What is wrong with a rating's value on its own scale, which is 1 to 5 where
 * the markup names no other. "60%" and "6/10" carry their scale with them, and
 * of a value that is no number nothing can be said.
 */
function ratingProblem(rating: Record<string, unknown>): string | null {
  const { ratingValue, worstRating, bestRating } = rating;
  if (typeof ratingValue === 'string' && /^\d+,\d+$/.test(ratingValue.trim())) {
    return `ratingValue "${ratingValue.trim()}" needs a point for its decimals, not a comma`;
  }
  const value = numberIn(ratingValue);
  const worst = numberIn(worstRating ?? 1);
  const best = numberIn(bestRating ?? 5);
  if (value === null || worst === null || best === null || (value >= worst && value <= best)) return null;
  return `ratingValue ${value} is outside its scale of ${worst} to ${best}${bestRating === undefined && value > best ? ' (add bestRating if the scale is another)' : ''}`;
}

const isRated = (item: TypedItem) => item.type === 'Review' || item.type === 'AggregateRating';

/** Every item of the syntax that holds the page's ratings: JSON-LD speaks first, as in `findItemsByType` */
function itemsWithRatings(page: MarkupPage): TypedItem[] {
  const inJsonLd = extractJsonLdScripts(page.$).flatMap((script) => extractTypedItems(script));
  return inJsonLd.some(isRated) ? inJsonLd : markupItems(page.$, baseUrlOf(page));
}

const reviewsIn = (items: TypedItem[]) => items.filter((item) => item.type === 'Review');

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
    const items = itemsWithRatings(context);
    const reviews = reviewsIn(items);
    const aggregateRatings = items.filter((item) => item.type === 'AggregateRating');

    if (reviews.length === 0 && aggregateRatings.length === 0) {
      return pass('schema-review', 'No Review/AggregateRating schema found (not required)', {
        found: false,
      });
    }

    const issues: string[] = [];
    const warnings: string[] = [];
    const scaleProblems = new Set<string>();
    const judgeScale = (rating: Record<string, unknown>): void => {
      const problem = ratingProblem(rating);
      if (problem) scaleProblems.add(problem);
    };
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
        if (typeof rating === 'object' && rating !== null) {
          if (!rating.ratingValue && rating.ratingValue !== 0) issues.push('reviewRating missing ratingValue');
          else judgeScale(rating);
        }
      }
    }

    // Validate AggregateRatings
    for (const agg of aggregateRatings) {
      if (!hasField(agg, 'ratingValue')) {
        issues.push('AggregateRating missing ratingValue');
      } else {
        judgeScale(agg.data);
      }
      if (!hasField(agg, 'reviewCount') && !hasField(agg, 'ratingCount')) {
        issues.push('AggregateRating should have reviewCount or ratingCount');
      }
    }

    const valueProblems = [...scaleProblems, ...dateProblems(context, ['datePublished'], (page) => reviewsIn(itemsWithRatings(page)))];
    warnings.push(...valueProblems);

    if (issues.length > 0) {
      return fail('schema-review', issues.slice(0, 3).join('; '), {
        reviewCount: reviews.length,
        aggregateRatingCount: aggregateRatings.length,
        issues,
        warnings,
      });
    }

    if (warnings.length > 0) {
      return warn('schema-review', valueProblems.length > 0 ? valueProblems.slice(0, 3).join('; ') : 'Review schema valid with suggestions', {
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
