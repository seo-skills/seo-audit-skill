import type { AuditContext } from '../../types.js';
import { NOT_SHOWN, searchAddress } from './search-address.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { pathText } from '../url-text.js';
import { DOCUMENT_TITLE } from '../document-title.js';
import { hreflangRegionIssue, isHreflangCode } from '../i18n/language-tag.js';

/**
 * Patterns that indicate generic/non-descriptive URLs
 */
const GENERIC_PATTERNS = [
  // Numeric IDs
  /^\/?\d+$/,
  /^\/?(p|post|page|article|product|item|id)[-_]?\d+$/i,
  /^\/?[\p{L}\p{M}\w]+[-_]?\d{4,}$/iu, // word followed by 4+ digits

  // UUID patterns
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,

  // Hash-like patterns
  /^\/?[\p{L}\p{M}\w]*[0-9a-f]{16,}[\p{L}\p{M}\w]*$/iu,

  // Common generic slugs
  /^\/?untitled(-\d+)?$/i,
  /^\/?new-page(-\d+)?$/i,
  /^\/?copy(-of)?(-\d+)?$/i,
];

/**
 * Patterns that indicate dynamic/parameterized URLs
 */
const DYNAMIC_PATTERNS = [
  // Query-based content
  /^\/?(\?|#)/,
  /\.(php|asp|aspx|jsp|cgi)\?/i,

  // Common CMS patterns with IDs
  /^\/?node\/\d+$/i,
  /^\/?\?p=\d+$/i,
  /^\/?index\.(php|html?)\?./i,
];

/** The file a server sends for a folder: `/index.html` is the homepage */
const INDEX_FILE = /^(?:index|default)\.(?:html?|php|aspx?|jsp)$/i;

const isLanguage = (code: string) => /^[a-z]{2}$/i.test(code) && isHreflangCode(code);
function isCountry(code: string): boolean {
  if (!/^[a-z]{2}$/i.test(code)) return false;
  const issue = hreflangRegionIssue(`en-${code}`);
  // /uk/ is written for the United Kingdom everywhere but in ISO 3166
  return issue === null || issue.likely !== undefined;
}

/** `/de`, `/pt-br`, `/uk`: a homepage, not a page that lacks a name. `/qr` is no language and no country */
function isLocale(segment: string): boolean {
  const [first, second, ...rest] = segment.split(/[-_]/);
  if (second === undefined) return isLanguage(first) || isCountry(first);
  return rest.length === 0 && /^[a-z]{2}$/i.test(second) && (isLanguage(first) || (isCountry(first) && isLanguage(second)));
}

/** `6.1`, `v2.0.3`: a version of the documentation. A bare number (`/en/42`) is as often an id */
const VERSION = /^v?\d+(?:\.\d+)+$/i;

/** The homepage of the site, of a language (`/de/`), of a country and language (`/gb/en/`, `/en/us`), or of one version of any of these (`/en/6.1/`) */
function isHomePath(path: string[]): boolean {
  const segments = VERSION.test(path.at(-1) ?? '') ? path.slice(0, -1) : path;
  if (segments.length === 0) return true;
  if (segments.length === 1) return isLocale(segments[0]);
  const [first, second] = segments;
  return segments.length === 2 && ((isCountry(first) && isLanguage(second)) || (isLanguage(first) && isCountry(second)));
}

/**
 * Minimum slug length to be considered descriptive
 */
const MIN_SLUG_LENGTH = 3;

const CJK_WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]{2}/u;

/**
 * Check if a slug segment appears to be descriptive
 */
function isDescriptiveSlug(slug: string): boolean {
  // Two characters are a word in Chinese, Japanese and Korean
  if (CJK_WORD.test(slug)) return true;

  // Too short to be descriptive
  if (slug.length < MIN_SLUG_LENGTH) {
    return false;
  }

  // Pure numbers are not descriptive
  if (/^\d+$/.test(slug)) {
    return false;
  }

  // Hash-like strings are not descriptive
  if (/^[0-9a-f]{8,}$/i.test(slug) && !/[g-zG-Z]/.test(slug)) {
    return false;
  }

  // Contains at least some letters
  return /\p{L}[\p{L}\p{M}]/u.test(slug);
}

/** Whether a two-letter name (`/qr`, `/hr`) is a word the page's own title or H1 uses */
function isNamedByPage(slug: string, heading: string): boolean {
  if (!/^\p{L}{2}$/u.test(slug)) return false;
  return heading.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).includes(slug.toLowerCase());
}

/**
 * Analyze URL slug for keyword presence
 *
 * @param heading - The page's title and H1, which say whether two letters name its subject
 */
function analyzeSlug(url: string, heading: string): {
  path: string;
  slugs: string[];
  hasDescriptiveSlug: boolean;
  isGeneric: boolean;
  isDynamic: boolean;
  issues: string[];
} {
  const issues: string[] = [];

  try {
    const urlObj = new URL(url);
    const path = pathText(urlObj);

    // Check for dynamic patterns
    const fullUrl = urlObj.pathname + urlObj.search;
    for (const pattern of DYNAMIC_PATTERNS) {
      if (pattern.test(fullUrl)) {
        return {
          path,
          slugs: [],
          hasDescriptiveSlug: false,
          isGeneric: false,
          isDynamic: true,
          issues: ['URL uses dynamic parameters instead of descriptive slugs'],
        };
      }
    }

    // Check for generic patterns
    for (const pattern of GENERIC_PATTERNS) {
      if (pattern.test(path)) {
        return {
          path,
          slugs: [],
          hasDescriptiveSlug: false,
          isGeneric: true,
          isDynamic: false,
          issues: ['URL uses generic identifiers instead of descriptive keywords'],
        };
      }
    }

    // Extract slug segments (exclude empty segments and file extensions)
    const written = path.split('/').filter((s) => s.length > 0);
    const segments = written.map((s) => s.replace(/\.[^.]+$/, '')); // Remove file extensions

    if (isHomePath(INDEX_FILE.test(written.at(-1) ?? '') ? written.slice(0, -1) : written)) {
      // Root path, or the homepage of a language - always pass
      return {
        path,
        slugs: [],
        hasDescriptiveSlug: true,
        isGeneric: false,
        isDynamic: false,
        issues: [],
      };
    }

    // Check if any segment is descriptive
    // Two letters count at the end of the path only: before it they are mostly a language
    const descriptiveSegments = segments.filter((segment, at) => isDescriptiveSlug(segment) || (at === segments.length - 1 && isNamedByPage(segment, heading)));
    const hasDescriptiveSlug = descriptiveSegments.length > 0;

    if (!hasDescriptiveSlug) {
      issues.push('URL path lacks descriptive keywords');
    }

    return {
      path,
      slugs: segments,
      hasDescriptiveSlug,
      isGeneric: false,
      isDynamic: false,
      issues,
    };
  } catch {
    return {
      path: url,
      slugs: [],
      hasDescriptiveSlug: false,
      isGeneric: false,
      isDynamic: false,
      issues: ['Could not parse URL'],
    };
  }
}

/**
 * Rule: Check if URL slug contains relevant keywords
 */
export const slugKeywordsRule = defineRule({
  id: 'url-slug-keywords',
  name: 'Slug Keywords',
  description:
    'Checks if URL slug contains relevant keywords rather than generic identifiers',
  category: 'url',
  weight: 15,
  run: async (context: AuditContext) => {
    const { url, $ } = context;
    const address = searchAddress(context);
    if (address === undefined) return notMeasured('url-slug-keywords', NOT_SHOWN, { url }, 'not-applicable');
    const analysis = analyzeSlug(address, `${$(DOCUMENT_TITLE).first().text()} ${$('h1').first().text()}`);

    const details = {
      url,
      ...(address !== url && { canonicalUrl: address }),
      path: analysis.path,
      slugSegments: analysis.slugs,
      hasDescriptiveSlug: analysis.hasDescriptiveSlug,
      isGeneric: analysis.isGeneric,
      isDynamic: analysis.isDynamic,
    };

    // Dynamic URLs with parameters are problematic
    if (analysis.isDynamic) {
      return fail(
        'url-slug-keywords',
        analysis.issues[0] || 'URL uses dynamic parameters instead of descriptive slugs',
        details
      );
    }

    // Generic IDs instead of keywords
    if (analysis.isGeneric) {
      return fail(
        'url-slug-keywords',
        analysis.issues[0] || 'URL uses generic identifiers instead of keywords',
        details
      );
    }

    // Has descriptive slugs
    if (analysis.hasDescriptiveSlug) {
      return pass(
        'url-slug-keywords',
        analysis.slugs.length > 0
          ? `URL contains descriptive keywords: ${analysis.slugs.join('/')}`
          : 'URL is a homepage, which needs no keywords in its path',
        details
      );
    }

    // Path lacks keywords but isn't obviously generic
    return warn(
      'url-slug-keywords',
      'URL path may lack descriptive keywords',
      details
    );
  },
});
