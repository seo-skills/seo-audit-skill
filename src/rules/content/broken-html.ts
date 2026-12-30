import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { counted } from '../count.js';
import { scanSource } from '../htmlval/source-scanner.js';

/**
 * Issue severity thresholds
 */
const WARN_THRESHOLD = 1; // Any issues = warn
const FAIL_THRESHOLD = 4; // Many issues = fail

/** A `src` or `srcset` a framework writes: `:src`, `v-bind:src`, `x-bind:src`, `ng-src`, `[src]` */
const BOUND_SRC = /^(?:(?:v-bind|x-bind)?:|ng-|ng-attr-)src(?:set)?$|^\[src(?:set)?\]$/;

/** One attribute as a browser reads it: only a quote right after "=" opens a value */
const ATTRIBUTE = /[\s/]*([^\s/>=][^\s/>=]*)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"'][^\s>]*)?)?/y;

/**
 * The tags that write one attribute twice, as `link media`, and how often. A
 * browser keeps the first and drops the second, so the parsed page no longer
 * shows it.
 */
function repeatedAttributes(html: string): Map<string, number> {
  const found = new Map<string, number>();
  for (const { name, start, closing } of scanSource(html).tags) {
    if (closing) continue;
    const seen = new Set<string>();
    ATTRIBUTE.lastIndex = start + 1 + name.length;
    for (let match = ATTRIBUTE.exec(html); match; match = ATTRIBUTE.exec(html)) {
      const attribute = match[1].toLowerCase();
      // A stray quote is read as part of a name: another mistake, and the names after it are no names
      if (/["'<]/.test(attribute)) break;
      if (seen.has(attribute)) found.set(`<${name} ${attribute}>`, (found.get(`<${name} ${attribute}>`) ?? 0) + 1);
      seen.add(attribute);
    }
  }
  return found;
}

/** An address whose quote was never closed runs on to the next quote, over the end tags between them */
const LINKING = new Set(['a', 'img', 'script', 'iframe', 'link', 'source', 'video', 'audio', 'form']);
const ADDRESS = /[\s"'](href|src|action)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

/**
 * The tags whose address lost its closing quote, as `a href`. The value then
 * holds an end tag, on a line of its own or up to the `name=` of the attribute whose
 * quote ended it. Code and mail in an address may hold markup of their own.
 */
function unclosedAddresses(html: string): string[] {
  const found: string[] = [];
  for (const { name, start, end, closing } of scanSource(html).tags) {
    if (closing || !LINKING.has(name)) continue;
    const tag = html.slice(start, end);
    if (!tag.includes('</')) continue;
    for (const [, attribute, double, single] of tag.matchAll(ADDRESS)) {
      const value = double ?? single;
      if (/^\s*(?:javascript|data|mailto|sms):/i.test(value)) continue;
      if (/[\r\n]\s*<\/[a-z]/i.test(value) || /<\/[a-z][^>]*>[\s\S]*\s[a-z-]+\s*=\s*$/i.test(value)) found.push(`<${name} ${attribute.toLowerCase()}>`);
    }
  }
  return found;
}

/**
 * Rule: Check for broken/malformed HTML structure
 *
 * Checks for:
 * - Invalid nesting (block elements inside inline ones)
 * - Images without a source
 * - Deprecated elements
 * - An attribute written twice in one tag
 * - An address whose closing quote is missing, which takes the markup after it with it
 *
 * Duplicate IDs, empty headings, unnamed buttons and unlabelled inputs have
 * rules of their own in the accessibility category, which score them; a link
 * with an empty href is links-invalid's finding.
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

    // 2. Check for images without src; a lazy loader's image names it elsewhere,
    // and one a script fills in (Vue, Alpine, Angular) binds it
    const imagesWithoutSrc = $('img:not([src]), img[src=""]').filter(
      (_, el) => !Object.keys(el.attribs).some((name) => name === 'srcset' || name.startsWith('data-') || BOUND_SRC.test(name))
    );
    const noSrc = imagesWithoutSrc.not('[src]');
    const emptySrc = imagesWithoutSrc.length - noSrc.length;
    if (imagesWithoutSrc.length > 0) {
      issues.push({
        type: 'missing-attribute',
        element: '<img>',
        details: [
          noSrc.length > 0 && `${counted(noSrc.length, 'image')} without src attribute`,
          emptySrc > 0 && `${counted(emptySrc, 'image')} with an empty src attribute`,
        ].filter(Boolean).join(', '),
      });
    }

    // 3. Check for deprecated elements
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

    // 4. Check for an attribute written twice
    const repeated = [...repeatedAttributes(context.html)];
    if (repeated.length > 0) {
      issues.push({
        type: 'duplicate-attribute',
        element: repeated[0][0],
        details: `Attribute written twice in one tag, of which a browser drops the second: ${repeated.slice(0, 5).map(([where, count]) => `${where} (found ${count})`).join(', ')}`,
      });
    }

    // 5. Check for an address that never ends
    const unclosed = unclosedAddresses(context.html);
    if (unclosed.length > 0) {
      issues.push({
        type: 'unclosed-quote',
        element: unclosed[0],
        details: `Closing quote missing, so a browser reads the markup up to the next quote as part of the address, and shows none of it: ${[...new Set(unclosed)].join(', ')} (found ${unclosed.length})`,
      });
    }

    // Categorize issues
    const criticalCount = issues.filter(
      (i) => i.type === 'invalid-nesting' || i.type === 'unclosed-quote'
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
        'duplicate-attribute': issues.filter((i) => i.type === 'duplicate-attribute').length,
        'unclosed-quote': issues.filter((i) => i.type === 'unclosed-quote').length,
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
