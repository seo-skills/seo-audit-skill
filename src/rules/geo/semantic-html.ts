import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn, fail } from '../define-rule.js';
import { counted } from '../count.js';
import { isBotProtection } from '../../pages/bot-protection.js';
import { isVisitorUrl } from '../visitor-url.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { awaitsScript, forwardsTo } from '../content/utils/unread-page.js';
import { isCertainArticle } from '../content/certain-article.js';
import { whyNotInSearch } from '../../pages/shown-instead.js';

/**
 * Semantic HTML5 elements that help AI systems understand content structure.
 * Ordered roughly by importance for machine comprehension.
 */
const SEMANTIC_ELEMENTS = [
  'article',
  'section',
  'nav',
  'aside',
  'main',
  'header',
  'footer',
  'figure',
  'figcaption',
  'time',
  'mark',
  'details',
  'summary',
] as const;

/**
 * Minimum recommended semantic elements for good AI readability.
 * These provide the structural backbone that LLMs and search engines rely on.
 */
const RECOMMENDED_ELEMENTS = ['main', 'article', 'header', 'footer', 'nav'];

/** Only what the page lacks: advice to add an element it has is wrong */
const addMissing = (missing: readonly string[]): string =>
  `Add ${missing.map((name) => `<${name}>`).join(', ')} around the part of the page each is for, so that screen readers and other programs can tell the parts apart`;

/**
 * Rule: Semantic HTML for AI/GEO Readiness
 *
 * Checks whether the page uses semantic HTML5 elements that help AI systems
 * understand content structure. Generative Engine Optimization (GEO) depends
 * on machine-readable markup; semantic elements provide clear signals about
 * content roles, boundaries, and relationships.
 *
 * Scoring:
 * - 5+ distinct semantic elements: pass
 * - 3-4 distinct semantic elements: warn, or pass when no recommended one is missing
 * - 0-2 distinct semantic elements: fail
 */
export const semanticHtmlRule = defineRule({
  id: 'geo-semantic-html',
  name: 'Semantic HTML Structure',
  description:
    'Checks if the page uses semantic HTML5 elements that help AI systems understand content structure',
  category: 'geo',
  weight: 25,
  run: (context: AuditContext) => {
    const { $ } = context;
    if (isBotProtection(context)) {
      return notMeasured('geo-semantic-html', 'Not judged: a bot protection page answered in place of this page', undefined, 'could-not-verify');
    }
    const target = forwardsTo(context);
    if (target !== null) {
      return notMeasured('geo-semantic-html', `Not judged: the page forwards to ${target} at once`, undefined, 'not-applicable');
    }

    const found: string[] = [];
    const missing: string[] = [];
    const elementCounts: Record<string, number> = {};

    for (const element of SEMANTIC_ELEMENTS) {
      // `<section role="main">` names the main area as `<main>` does
      const count = $(element === 'main' ? 'main, [role="main"]' : element).length;
      if (count > 0) {
        found.push(element);
        elementCounts[element] = count;
      }
    }

    // Determine which recommended elements are missing
    for (const element of RECOMMENDED_ELEMENTS) {
      // A landing page or a list has no article to mark up
      if (found.includes(element) || (element === 'article' && !isCertainArticle($, finalUrlOf(context)))) continue;
      missing.push(element);
    }

    const distinctCount = found.length;

    const details: Record<string, unknown> = {
      found,
      foundCount: distinctCount,
      elementCounts,
      missingRecommended: missing,
      totalSemanticChecked: SEMANTIC_ELEMENTS.length,
    };

    if (distinctCount >= 5) {
      return pass(
        'geo-semantic-html',
        `Excellent semantic HTML structure (${distinctCount} distinct semantic elements found)`,
        details
      );
    }

    if (distinctCount >= 3 && missing.length === 0) {
      return pass('geo-semantic-html', `The page has every semantic element it needs (${found.join(', ')})`, details);
    }

    if (isVisitorUrl(finalUrlOf(context))) {
      return notMeasured('geo-semantic-html', "Not judged: a visitor's own page, such as a sign-in or a basket, holds nothing for an AI system to read", details, 'not-applicable');
    }

    if (awaitsScript(context)) {
      return notMeasured('geo-semantic-html', "Not judged: a script writes this page's content; audit it with rendering to read its structure", details, 'needs-render');
    }

    const hidden = whyNotInSearch(context);
    if (hidden) {
      return notMeasured('geo-semantic-html', `Not judged: ${hidden}, so AI answers built on search do not show it`, details, 'not-applicable');
    }

    if (distinctCount >= 3) {
      return warn(
        'geo-semantic-html',
        `Partial semantic structure (${distinctCount} distinct semantic elements), could improve by adding: ${missing.join(', ')}`,
        { ...details, recommendation: addMissing(missing) }
      );
    }

    return fail(
      'geo-semantic-html',
      `The page has ${distinctCount === 0 ? 'no semantic element' : `only ${counted(distinctCount, 'semantic element')}`}, and no ${missing.map((name) => `<${name}>`).join(', ')}`,
      {
        ...details,
        recommendation: addMissing(missing),
      }
    );
  },
});
