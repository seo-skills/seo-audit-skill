import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { isRobotsTag, withHeadBreakNote } from '../htmlval/head-source.js';

/**
 * Split a robots directive string (meta content or X-Robots-Tag value) into
 * lowercase tokens. A preview limit keeps its value, however it is spaced:
 * the `none` of `max-image-preview: none` is no `noindex`.
 */
export function parseRobotsDirectives(content: string): string[] {
  return content
    .toLowerCase()
    .replace(/\b(max-(?:snippet|image-preview|video-preview))\s*:\s*/g, '$1:')
    .split(/[,\s]+/)
    .map((d) => d.trim())
    .filter((d) => d.length > 0);
}

/** A directive split in two, `no index` or `no-follow`: crawlers read `noindex` as one word and skip anything else */
const SPLIT_DIRECTIVE = /^no[\s_-]+(index|follow|archive|snippet|imageindex)$/;

/** The split directives in one robots value, as written */
function splitDirectives(content: string): string[] {
  return content
    .toLowerCase()
    .split(',')
    .map((part) => part.replace(/^\s*[\w-]+\s*:/, '').trim())
    .filter((part) => SPLIT_DIRECTIVE.test(part));
}

/**
 * Rule: Check robots meta tag for indexing directives
 *
 * Detects directives like noindex, nofollow, nosnippet that may
 * limit search visibility or indexation, and the misspelt ones (`no index`)
 * that were meant to and do nothing.
 */
const check = defineRule({
  id: 'core-robots-meta',
  name: 'Robots Meta',
  description: 'Reads meta robots and X-Robots-Tag for noindex, nofollow and similar directives',
  category: 'core',
  weight: 5,
  run: async (context: AuditContext) => {
    const { $, headers } = context;

    const issues: string[] = [];
    const allDirectives: { source: string; directives: string[] }[] = [];

    // Restrictive directives that limit visibility. `noarchive` is none: it
    // hides a cached copy, and the page is indexed, ranked and shown as before
    const restrictiveDirectives = [
      'noindex',
      'nofollow',
      'nosnippet', // Also checked by nosnippet rule, but relevant here for completeness
      'noimageindex',
      'none', // Equivalent to noindex, nofollow
    ];

    // Parse directive content
    const parseDirectives = parseRobotsDirectives;

    // Check meta robots tag
    const robotsMeta = $('meta[name="robots" i]');
    robotsMeta.each((_, el) => {
      const content = $(el).attr('content') || '';
      const directives = parseDirectives(content);
      allDirectives.push({ source: 'meta[name="robots" i]', directives });

      for (const directive of directives) {
        if (restrictiveDirectives.includes(directive)) {
          issues.push(`robots: "${directive}"`);
        }
      }
    });

    // Check googlebot meta tag
    const googlebotMeta = $('meta[name="googlebot" i]');
    googlebotMeta.each((_, el) => {
      const content = $(el).attr('content') || '';
      const directives = parseDirectives(content);
      allDirectives.push({ source: 'meta[name="googlebot" i]', directives });

      for (const directive of directives) {
        if (restrictiveDirectives.includes(directive)) {
          issues.push(`googlebot: "${directive}"`);
        }
      }
    });

    // Check bingbot meta tag
    const bingbotMeta = $('meta[name="bingbot" i]');
    bingbotMeta.each((_, el) => {
      const content = $(el).attr('content') || '';
      const directives = parseDirectives(content);
      allDirectives.push({ source: 'meta[name="bingbot" i]', directives });

      for (const directive of directives) {
        if (restrictiveDirectives.includes(directive)) {
          issues.push(`bingbot: "${directive}"`);
        }
      }
    });

    // Check X-Robots-Tag header
    const xRobotsTag = headers['x-robots-tag'] || headers['X-Robots-Tag'] || '';
    if (xRobotsTag) {
      const directives = parseDirectives(xRobotsTag);
      allDirectives.push({ source: 'X-Robots-Tag header', directives });

      for (const directive of directives) {
        if (restrictiveDirectives.includes(directive)) {
          issues.push(`X-Robots-Tag: "${directive}"`);
        }
      }
    }

    if (issues.length > 0) {
      return warn(
        'core-robots-meta',
        `Restrictive indexing directives found: ${issues.join(', ')}`,
        {
          issues,
          allDirectives,
          impact: 'These directives may limit search visibility or prevent indexation',
          recommendation: 'Remove restrictive directives unless intentionally blocking search engines',
        }
      );
    }

    const values = $('meta[name="robots" i], meta[name="googlebot" i], meta[name="bingbot" i]')
      .toArray()
      .map((el) => $(el).attr('content') ?? '');
    const ignored = [...new Set([...values, xRobotsTag].flatMap(splitDirectives))];
    if (ignored.length > 0) {
      const correct = ignored.map((directive) => directive.replace(/[\s_-]+/, ''));
      return warn(
        'core-robots-meta',
        `Robots directive ${ignored.map((directive) => `"${directive}"`).join(', ')} is not one search engines know, so they ignore it: write ${correct.join(', ')}`,
        {
          ignoredDirectives: ignored,
          allDirectives,
          impact: 'The page can be indexed and its links followed, although the tag was written to stop that',
          recommendation: `Write ${correct.join(', ')} as one word, or remove the tag if the page should be indexed`,
        }
      );
    }

    // Check if any robots directives exist at all
    if (allDirectives.length === 0) {
      return pass(
        'core-robots-meta',
        'No robots meta tag found (default: index, follow)',
        { allDirectives: [], defaultBehavior: 'index, follow' }
      );
    }

    return pass(
      'core-robots-meta',
      'Robots directives allow indexing',
      { allDirectives }
    );
  },
});

/** A note when the tag is written after something that closed <head> early */
export const robotsMetaRule = withHeadBreakNote(check, isRobotsTag, 'robots meta tag');
