import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';

/**
 * Issue severity thresholds
 */
const WARN_THRESHOLD = 1; // Any issues = warn
const FAIL_THRESHOLD = 4; // Many issues = fail

/**
 * Rule: Check for broken/malformed HTML structure
 *
 * Checks for:
 * - Invalid nesting (block elements inside inline ones)
 * - Images without a source, links with an empty href
 * - Deprecated elements
 *
 * Duplicate IDs, empty headings, unnamed buttons and unlabelled inputs have
 * rules of their own in the accessibility category, which score them.
 */
export const brokenHtmlRule = defineRule({
  id: 'content-broken-html',
  name: 'Broken HTML',
  description: 'Checks for malformed HTML structure issues',
  category: 'content',
  weight: 4,
  run: async (context: AuditContext) => {
    const { $ } = context;
    const issues: Array<{ type: string; element: string; details: string }> = [];

    // 1. Check for invalid nesting patterns
    // Block elements inside inline elements (common mistake)
    // <a> is left out: it may hold any content its parent may (WHATWG HTML,
    // "transparent" content model), so a card wrapped in a link is valid
    const inlineElements = ['span', 'em', 'strong', 'b', 'i', 'label'];
    const blockElements = ['div', 'p', 'section', 'article', 'ul', 'ol', 'table', 'form'];

    for (const inline of inlineElements) {
      for (const block of blockElements) {
        const nested = $(`${inline} > ${block}`);
        if (nested.length > 0) {
          issues.push({
            type: 'invalid-nesting',
            element: `<${inline}> > <${block}>`,
            details: `Block element <${block}> inside inline element <${inline}> (found ${nested.length})`,
          });
        }
      }
    }

    // 2. Check for images without src; a lazy loader's image names it elsewhere
    const imagesWithoutSrc = $('img:not([src]), img[src=""]').filter(
      (_, el) => !Object.keys(el.attribs).some((name) => name === 'srcset' || name.startsWith('data-'))
    );
    if (imagesWithoutSrc.length > 0) {
      issues.push({
        type: 'missing-attribute',
        element: '<img>',
        details: `${imagesWithoutSrc.length} image(s) without src attribute`,
      });
    }

    // 3. Check for links that lead nowhere: an empty href reloads the page. An
    // <a> with no href at all is valid HTML, a placeholder link
    const emptyLinks = $('a[href]').filter((_, el) => $(el).attr('href')?.trim() === '');
    if (emptyLinks.length > 0) {
      issues.push({
        type: 'missing-attribute',
        element: '<a>',
        details: `${emptyLinks.length} link(s) with an empty href`,
      });
    }

    // 4. Check for deprecated elements
    const deprecatedElements = [
      'center',
      'font',
      'marquee',
      'blink',
      'strike',
      'big',
      'tt',
    ];
    for (const tag of deprecatedElements) {
      const found = $(tag);
      if (found.length > 0) {
        issues.push({
          type: 'deprecated-element',
          element: `<${tag}>`,
          details: `Deprecated element found (${found.length} instance${found.length > 1 ? 's' : ''})`,
        });
      }
    }

    // Categorize issues
    const criticalCount = issues.filter(
      (i) => i.type === 'invalid-nesting'
    ).length;
    const minorCount = issues.length - criticalCount;

    const details = {
      issueCount: issues.length,
      criticalCount,
      minorCount,
      issues: issues.slice(0, 15), // Limit to first 15
      categories: {
        'invalid-nesting': issues.filter((i) => i.type === 'invalid-nesting').length,
        'missing-attribute': issues.filter((i) => i.type === 'missing-attribute').length,
        'deprecated-element': issues.filter((i) => i.type === 'deprecated-element').length,
      },
    };

    if (issues.length >= FAIL_THRESHOLD) {
      return fail(
        'content-broken-html',
        `Significant HTML structure issues: ${issues.length} problems found`,
        {
          ...details,
          impact:
            'Malformed HTML can cause rendering issues, accessibility problems, and may confuse search engine parsers',
          recommendation:
            'Use an HTML validator to identify and fix structural issues. Start with the nesting errors.',
        }
      );
    }

    if (issues.length >= WARN_THRESHOLD) {
      return warn(
        'content-broken-html',
        `HTML structure issues found: ${issues.length} problem${issues.length > 1 ? 's' : ''}`,
        {
          ...details,
          impact: 'Minor HTML issues may affect accessibility or cause subtle rendering problems',
          recommendation:
            'Fix the markup errors listed. A browser often repairs broken HTML silently; a crawler reading the raw source may not.',
        }
      );
    }

    return pass('content-broken-html', 'No significant HTML structure issues detected', {
      ...details,
      note: 'HTML structure appears well-formed',
    });
  },
});
