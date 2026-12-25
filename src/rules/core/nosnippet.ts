import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';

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
    const { $, headers } = context;

    const issues: string[] = [];
    const directives: string[] = [];

    // Check meta robots tags
    const robotsMeta = $('meta[name="robots" i]');
    robotsMeta.each((_, el) => {
      const content = $(el).attr('content')?.toLowerCase() || '';
      directives.push(content);

      if (content.includes('nosnippet')) {
        issues.push('Meta robots contains "nosnippet"');
      }

      // max-snippet:0 blocks snippets; -1 means no limit
      const zero = zeroSnippet(content);
      if (zero !== null) {
        issues.push(`Meta robots contains "max-snippet:${zero}" (blocks snippets)`);
      }
    });

    // Check googlebot-specific meta tag
    const googlebotMeta = $('meta[name="googlebot" i]');
    googlebotMeta.each((_, el) => {
      const content = $(el).attr('content')?.toLowerCase() || '';
      directives.push(`googlebot: ${content}`);

      if (content.includes('nosnippet')) {
        issues.push('Meta googlebot contains "nosnippet"');
      }

      const zero = zeroSnippet(content);
      if (zero !== null) {
        issues.push(`Meta googlebot contains "max-snippet:${zero}" (blocks snippets)`);
      }
    });

    // Check X-Robots-Tag header
    const xRobotsTag = headers['x-robots-tag'] || headers['X-Robots-Tag'] || '';
    if (xRobotsTag) {
      const lowerTag = xRobotsTag.toLowerCase();
      directives.push(`X-Robots-Tag: ${xRobotsTag}`);

      if (lowerTag.includes('nosnippet')) {
        issues.push('X-Robots-Tag header contains "nosnippet"');
      }

      const zero = zeroSnippet(lowerTag);
      if (zero !== null) {
        issues.push(`X-Robots-Tag header contains "max-snippet:${zero}" (blocks snippets)`);
      }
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
