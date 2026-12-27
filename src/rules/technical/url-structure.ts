import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { pathText, uppercaseLetters } from '../url-text.js';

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
 * Analyzes URL structure for SEO best practices
 */
function analyzeUrlStructure(url: string): {
  hasUnderscores: boolean;
  hasUppercase: boolean;
  pathLength: number;
  totalLength: number;
  issues: string[];
  path: string;
} {
  const issues: string[] = [];

  try {
    const urlObj = new URL(url);
    const path = pathText(urlObj);
    const pathLength = [...path].length;
    // What a server or a browser limits is the encoded URL it is sent
    const totalLength = url.length;

    // Check for underscores in path
    const hasUnderscores = path.includes('_');
    if (hasUnderscores) {
      issues.push('URL contains underscores (use hyphens instead)');
    }

    // Check for uppercase letters in path
    const hasUppercase = uppercaseLetters(path).length > 0;
    if (hasUppercase) {
      issues.push('URL contains uppercase letters (should be lowercase)');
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
      hasUppercase,
      pathLength,
      totalLength,
      issues,
      path,
    };
  } catch {
    return {
      hasUnderscores: false,
      hasUppercase: false,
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
    'Checks that URL uses hyphens (not underscores), is lowercase, and has reasonable length',
  category: 'technical',
  weight: 1,
  run: async (context: AuditContext) => {
    const { url } = context;
    const analysis = analyzeUrlStructure(url);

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

    // Critical issues that can hurt SEO
    const hasCriticalIssues = analysis.hasUnderscores || analysis.hasUppercase;

    if (hasCriticalIssues) {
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
