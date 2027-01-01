import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { addressText } from '../url-text.js';
import { bodyTextWithout } from '../content/utils/text-extractor.js';
import { findItemsByType } from './utils.js';
import type { CheerioAPI } from 'cheerio';
import type { AnyNode } from 'domhandler';

/** Pages a star rating does not belong on. */
const OFF_TOPIC = /\/(privacy|terms|tos|legal|cookie|login|signin|cart|checkout|account)(\/|$)/i;

const NOT_TEXT = 'script, style, noscript';

/** A class or id that names a rating, in the languages templates are written in */
const RATING_BOX = /rating|review|stars?(?![a-z])|score|bewertung|sterne|puan|yorum/i;

/** Whether a text or one of the three elements around it is named after a rating */
function isInRatingBox($: CheerioAPI, node: AnyNode): boolean {
  return $(node).parents().slice(0, 3).toArray().some((el) => RATING_BOX.test(`${$(el).attr('class') ?? ''} ${$(el).attr('id') ?? ''}`));
}

/**
 * Whether the page shows a rating under another spelling: 4.80 as "4.8", 4.23
 * as "4,2", 3.0 as "3". Each text is read by itself, because "4.8" and the
 * "376 reviews" beside it run together in the text of the page. A whole number
 * is on every page, so it counts only as "3 out of 5" or in a rating's box.
 */
function isShownRounded($: CheerioAPI, value: string): boolean {
  const number = Number(value.replace(',', '.'));
  if (!Number.isFinite(number)) return false;
  const rounded = Math.round(number * 10) / 10;
  // A half goes either way: 4.25 is shown as 4.2 and as 4.3
  const nearest = [Math.floor(number * 10) / 10, Math.ceil(number * 10) / 10].filter((form) => Math.abs(form - number) < 0.0501);
  const decimals = [...new Set([String(number), ...nearest.map((form) => form.toFixed(1))])].filter((form) => form.includes('.'));
  const written = new RegExp(`(?<![\\d.,])(?:${decimals.map((form) => form.replace('.', '[.,]')).join('|')})(?![\\d]|[.,]\\d)`);
  const whole = Number.isInteger(rounded) ? new RegExp(`(?<![\\d.,])${rounded}(?![\\d]|[.,]\\d)`) : undefined;
  const ofFive = Number.isInteger(rounded) ? new RegExp(`(?<![\\d.,])${rounded}\\s*(?:/|out of|of|von|sur|de|su|van)\\s*(?:5|10)(?!\\d)`, 'i') : undefined;

  const shows = (node: AnyNode): boolean => {
    if (node.type === 'text') {
      return written.test(node.data) || ofFive?.test(node.data) === true || (whole?.test(node.data) === true && isInRatingBox($, node));
    }
    return 'children' in node && !$(node).is(NOT_TEXT) && node.children.some(shows);
  };
  return $('body').toArray().some(shows);
}

/**
 * Rule: AggregateRating scope
 *
 * A rating stamped on a privacy or login URL will not be eligible, and a
 * ratingValue the reader cannot see is the self-serving pattern the
 * review-snippet guidelines describe. A value the page rounds is visible. Pages with no rating pass.
 */
export const ratingScopeRule = defineRule({
  id: 'schema-rating-scope',
  name: 'AggregateRating Scope',
  description:
    'Checks that AggregateRating is not on a legal or account URL and that ratingValue appears in visible text',
  category: 'schema',
  weight: 8,
  run: (context: AuditContext) => {
    const ratings = findItemsByType(context, 'AggregateRating');
    if (ratings.length === 0) {
      return pass('schema-rating-scope', 'No AggregateRating schema', { ratings: 0 });
    }

    let path = '';
    try {
      path = new URL(context.url).pathname;
    } catch {
      path = '';
    }

    const issues: string[] = [];
    if (OFF_TOPIC.test(path)) {
      issues.push(`AggregateRating on ${addressText(path)}`);
    }

    const pageText = bodyTextWithout(context.$, NOT_TEXT);
    const invisible = ratings
      .map((rating) => rating.data.ratingValue)
      .filter((value) => value !== undefined && value !== null)
      .map((value) => String(value).trim())
      .filter((value) => value.length > 0 && !pageText.includes(value) && !pageText.includes(value.replace('.', ',')))
      .filter((value) => !isShownRounded(context.$, value));

    if (invisible.length > 0) {
      issues.push(`ratingValue ${invisible.join(', ')} is not in the visible text`);
    }

    if (issues.length === 0) {
      return pass('schema-rating-scope', 'AggregateRating is on-topic and visible', {
        ratings: ratings.length,
      });
    }

    return warn('schema-rating-scope', issues.join('; '), {
      ratings: ratings.length,
      recommendation:
        'Put AggregateRating only on the page the rating is about, and show the same ratingValue in the visible text.',
    });
  },
});
