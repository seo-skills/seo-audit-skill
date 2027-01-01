import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { keptNames } from '../url/kept-names.js';
import { BETWEEN_WORDS } from '../url/underscores.js';
import { pathText } from '../url-text.js';

/**
 * Maximum recommended URL path length
 */
const MAX_URL_PATH_LENGTH = 100;

/**
 * Maximum recommended total URL length
 */
const MAX_URL_TOTAL_LENGTH = 2048;

/**
 * The characters of a decoded path that a clean URL does without. Characters
 * outside ASCII are left to `url-non-ascii`, which counts and names them.
 */
function specialCharacters(path: string): string[] {
  const found = path.match(/%[c-f][0-9a-f](?:%[89ab][0-9a-f])+|%[0-9a-f]{2}|[^a-zA-Z0-9\-_./\u0080-\u{10FFFF}]/giu) ?? [];
  return [...new Set(found.map(nameOf))];
}

/** What a reader calls a character that stayed percent-encoded */
function nameOf(character: string): string {
  if (character === '%20') return 'space';
  const code = /^%([2-7][0-9a-f])$/i.exec(character)?.[1];
  // An encoded slash is part of a name; "/" alone would read as a separator
  return code && code.toLowerCase() !== '2f' && code.toLowerCase() !== '7f' ? String.fromCharCode(Number.parseInt(code, 16)) : character;
}

/**
 * Analyzes URL structure for SEO best practices. Uppercase letters are left to
 * `url-uppercase`: one letter cost a page twice when both judged it.
 */
function analyzeUrlStructure(context: AuditContext): {
  hasUnderscores: boolean;
  pathLength: number;
  totalLength: number;
  issues: string[];
  path: string;
} {
  const { url } = context;
  const issues: string[] = [];

  try {
    const urlObj = new URL(url);
    const path = pathText(urlObj);
    const pathLength = [...path].length;
    // What a server or a browser limits is the encoded URL it is sent
    const totalLength = url.length;

    // Check for underscores in path, those between words as url-underscores reads them
    const hasUnderscores = keptNames(context, path).words.search(BETWEEN_WORDS) !== -1;
    if (hasUnderscores) {
      issues.push('URL contains underscores (use hyphens instead)');
    }

    // Check path length
    if (pathLength > MAX_URL_PATH_LENGTH) {
      issues.push(
        `URL path is ${pathLength} characters (recommended max: ${MAX_URL_PATH_LENGTH})`
      );
    }

    // Check total URL length
    if (totalLength > MAX_URL_TOTAL_LENGTH) {
      issues.push(
        `Total URL length is ${totalLength} characters (max: ${MAX_URL_TOTAL_LENGTH})`
      );
    }

    // Check for multiple consecutive hyphens
    if (/--+/.test(path)) {
      issues.push('URL contains multiple consecutive hyphens');
    }

    // Check for special characters (excluding common allowed ones)
    const specialChars = specialCharacters(path);
    if (specialChars.length > 0) {
      issues.push(`URL contains special characters: ${specialChars.join(', ')}`);
    }

    // Check for file extensions that might indicate non-friendly URLs
    if (/\.(php|asp|aspx|jsp|cgi)\??/i.test(path)) {
      issues.push('URL contains server-side file extension (consider clean URLs)');
    }

    // Check for query parameters (not inherently bad but worth noting)
    if (urlObj.search.length > 0) {
      const paramCount = urlObj.searchParams.size;
      if (paramCount > 3) {
        issues.push(`URL has ${paramCount} query parameters (may impact crawlability)`);
      }
    }

    return {
      hasUnderscores,
      pathLength,
      totalLength,
      issues,
      path,
    };
  } catch {
    return {
      hasUnderscores: false,
      pathLength: 0,
      totalLength: url.length,
      issues: ['Could not parse URL'],
      path: '',
    };
  }
}

/**
 * Rule: Check URL structure follows SEO best practices
 */
export const urlStructureRule = defineRule({
  id: 'technical-url-structure',
  name: 'URL Structure',
  description:
    'Checks that URL uses hyphens (not underscores), has no special characters, and has reasonable length',
  category: 'technical',
  weight: 1,
  run: async (context: AuditContext) => {
    const { url } = context;
    const analysis = analyzeUrlStructure(context);

    if (analysis.issues.length === 0) {
      return pass(
        'technical-url-structure',
        'URL follows SEO best practices',
        {
          url,
          path: analysis.path,
          pathLength: analysis.pathLength,
          totalLength: analysis.totalLength,
        }
      );
    }

    // Google reads a hyphen as a space between words, and an underscore as none
    if (analysis.hasUnderscores) {
      return fail(
        'technical-url-structure',
        `URL has structural issues: ${analysis.issues.join('; ')}`,
        {
          url,
          path: analysis.path,
          pathLength: analysis.pathLength,
          totalLength: analysis.totalLength,
          issues: analysis.issues,
        }
      );
    }

    // Non-critical issues (length, query params, etc.)
    return warn(
      'technical-url-structure',
      `URL has minor structural issues: ${analysis.issues.join('; ')}`,
      {
        url,
        path: analysis.path,
        pathLength: analysis.pathLength,
        totalLength: analysis.totalLength,
        issues: analysis.issues,
      }
    );
  },
});
