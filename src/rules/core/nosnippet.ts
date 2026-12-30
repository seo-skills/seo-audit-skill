import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { googleRobotsText, isNoindex } from '../../pages/indexability.js';

/**
 * Rule: Detect nosnippet directive that blocks search engine snippets
 *
 * With nosnippet, a result shows only its title and URL. With no text under
 * the title, searchers have little reason to pick it, so clicks drop.
 *
 * `max-snippet:0` does the same. `max-snippet:-1` means "no limit" (Google
 * Search Central, "Robots meta tag, data-nosnippet, and X-Robots-Tag
 * specifications"), so it allows the longest snippet and is not flagged.
 */
/** The max-snippet value, if it forbids any snippet text: only zero does */
function zeroSnippet(directives: string): string | null {
  const match = directives.match(/max-snippet\s*:\s*(-?\d+)/);
  return match && parseInt(match[1], 10) === 0 ? match[1] : null;
}

export const nosnippetRule = defineRule({
  id: 'core-nosnippet',
  name: 'Nosnippet Directive',
  description: 'Flags pages whose robots directives forbid a search result snippet',
  category: 'core',
  weight: 7,
  run: async (context: AuditContext) => {
    const issues: string[] = [];
    const directives: string[] = [];

    // What the page tells Google; a directive for another crawler is not Google's
    for (const { tag, text } of googleRobotsText(context)) {
      const content = text.toLowerCase().trim();
      const place = tag === undefined ? 'X-Robots-Tag header' : `Meta ${tag}`;
      directives.push(tag === undefined ? `X-Robots-Tag: ${text.trim()}` : tag === 'googlebot' ? `googlebot: ${content}` : content);

      if (content.includes('nosnippet')) issues.push(`${place} contains "nosnippet"`);

      // max-snippet:0 blocks snippets; -1 means no limit
      const zero = zeroSnippet(content);
      if (zero !== null) issues.push(`${place} contains "max-snippet:${zero}" (blocks snippets)`);
    }

    if (issues.length > 0 && isNoindex(context)) {
      return notMeasured('core-nosnippet', 'The page is noindex, so it has no search result to show a snippet in', { issues, directives }, 'not-applicable');
    }

    if (issues.length > 0) {
      return warn(
        'core-nosnippet',
        `Page blocks search snippets: ${issues.join('; ')}`,
        {
          issues,
          directives,
          impact: 'The result shows no text summary under its title, which usually costs clicks',
          recommendation:
            'Remove nosnippet or max-snippet:0 unless the page must show no snippet; to allow any length, use max-snippet:-1',
        }
      );
    }

    return pass(
      'core-nosnippet',
      'Page allows search engine snippets',
      { directives: directives.length > 0 ? directives : ['none found'] }
    );
  },
});
