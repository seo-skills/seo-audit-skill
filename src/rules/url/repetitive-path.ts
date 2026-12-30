import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { lowerCaseAddress, pathText } from '../url-text.js';

/** Two equal numbers are two numbers: the twelfth of December (`/2026/12/12/`), or an id and a page (`/list/60/0/0`) */
const isNumber = (segment: string): boolean => /^\d+$/.test(segment);

/**
 * Rule: Check for repeated segments in URL path
 *
 * Repetitive path segments like `/blog/blog/` or `/products/products/`
 * indicate misconfigured routing or URL generation. They waste crawl
 * budget and create confusing, non-canonical URLs. Numbers
 * (`/2026/12/12/`) are no repetition.
 */
export const repetitivePathRule = defineRule({
  id: 'url-repetitive-path',
  name: 'Repetitive Path Segments',
  description:
    'Checks for consecutive duplicate segments in the URL path (e.g., /blog/blog/)',
  category: 'url',
  weight: 4,
  run: async (context: AuditContext) => {
    const { url } = context;

    try {
      const urlObj = new URL(url);
      const pathname = urlObj.pathname;

      const segments = pathText(urlObj)
        .split('/')
        .filter((s) => s.length > 0)
        .map(lowerCaseAddress);

      const duplicates: string[] = [];

      for (let i = 1; i < segments.length; i++) {
        if (segments[i] === segments[i - 1] && !isNumber(segments[i])) {
          duplicates.push(segments[i]);
        }
      }

      if (duplicates.length === 0) {
        return pass(
          'url-repetitive-path',
          'URL path has no repetitive segments',
          { url, path: pathname, segments }
        );
      }

      const uniqueDuplicates = [...new Set(duplicates)];

      return fail(
        'url-repetitive-path',
        `URL path contains repetitive segments: ${uniqueDuplicates.map((d) => `/${d}/${d}/`).join(', ')}`,
        {
          url,
          path: pathname,
          segments,
          repeatedSegments: uniqueDuplicates,
          fix: 'Remove the second of two equal path segments if the site adds it by mistake. Where they name two things, such as a maker and its product of the same name, leave the address as it is',
        }
      );
    } catch {
      return pass('url-repetitive-path', 'Could not parse URL', { url });
    }
  },
});
