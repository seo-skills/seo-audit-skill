import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { pathText } from '../url-text.js';
import { counted } from '../count.js';
import { keptNames } from './kept-names.js';

/** Underscores that join two words; one at an end of a name (`/_next`) separates nothing. Global, so not for `test()`, which keeps its place */
export const BETWEEN_WORDS = /(?<=[\p{L}\p{M}\p{N}])_+(?=[\p{L}\p{N}])/gu;

/**
 * Rule: Check if URL path uses underscores instead of hyphens
 *
 * Google treats hyphens as word separators but underscores as word joiners.
 * Using hyphens improves keyword recognition in URLs.
 */
export const underscoresRule = defineRule({
  id: 'url-underscores',
  name: 'Underscores in URL',
  description:
    'Checks if URL path uses underscores instead of hyphens; Google recommends hyphens as word separators',
  category: 'url',
  weight: 4,
  run: async (context: AuditContext) => {
    const { url } = context;

    try {
      const urlObj = new URL(url);
      const pathname = urlObj.pathname;

      // Root path is always fine
      if (pathname === '/' || pathname === '') {
        return pass('url-underscores', 'Root path has no underscores', {
          url,
          path: pathname,
        });
      }

      const address = pathText(urlObj);
      const names = keptNames(context, address);
      const underscoreMatches = names.words.match(BETWEEN_WORDS)?.join('');

      if (!underscoreMatches || underscoreMatches.length === 0) {
        const left = names.kept.filter((name) => name.includes('_'));
        const none = left.length > 0 ? `URL path has underscores only in ${left.join(', ')}, a name or an identifier that stays as it is` : 'URL path has no underscores between words';
        return pass('url-underscores', address.includes('_') ? none : 'URL path uses no underscores', {
          url,
          path: pathname,
          ...(left.length > 0 && { keptNames: left }),
        });
      }

      const suggestedPath = names.rewrite((words) => words.replace(BETWEEN_WORDS, (run) => '-'.repeat(run.length)));

      return warn(
        'url-underscores',
        `URL path contains ${counted(underscoreMatches.length, 'underscore')}; use hyphens instead`,
        {
          url,
          path: pathname,
          underscoreCount: underscoreMatches.length,
          fix: `Replace underscores with hyphens: ${suggestedPath}`,
        }
      );
    } catch {
      return pass('url-underscores', 'Could not parse URL', { url });
    }
  },
});
