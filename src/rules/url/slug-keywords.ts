import { onErrorScreen } from '../error-screen.js';
import type { AuditContext } from '../../types.js';
import { NOT_SHOWN, shownAddress } from './search-address.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { pathText } from '../url-text.js';
import { isVerificationFile } from '../../pages/verification-file.js';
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

/** A row's name and number (`item123`), or a random id: the page's heading may repeat it, and it still says nothing */
const ID_NAME = /^(?:p|post|page|article|product|item|id)[-_]?\d+$|[0-9a-f]{16}|[0-9a-f]{8}-[0-9a-f]{4}-/i;

/**
 * Whether the page's own title or H1 calls its subject by this part of the
 * address: `/qr`, `/es2019`, `/t10x`, and `/iso27001` where they write "ISO
 * 27001". A single letter must be a capital there, as X is, and no article.
 */
function isNamedByPage(slug: string, heading: string): boolean {
  if (!/\p{L}/u.test(slug) || ID_NAME.test(slug)) return false;
  const words = heading.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  if ([...slug].length === 1) return !/^[aio]$/i.test(slug) && words.includes(slug.toUpperCase());
  const name = slug.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
  if (name.length < 2) return false;
  return words.some((_, from) => {
    let joined = '';
    for (let at = from; at < words.length && joined.length < name.length; at++) joined += words[at].toLowerCase();
    return joined === name;
  });
}

/** `/2004/12/`, `/04/12/05/`: the archive of a month or a day, when the page's heading names the year. Its date is all there is to say */
function isDateArchive(path: string[], heading: string): boolean {
  if (path.length < 2 || path.length > 3) return false;
  const [year, month, day = '01'] = path;
  if (!/^(?:(?:19|20)\d{2}|\d{2})$/.test(year) || !/^(?:0?[1-9]|1[0-2])$/.test(month) || !/^(?:0?[1-9]|[12]\d|3[01])$/.test(day)) return false;
  return new RegExp(`(?<!\\d)${year.length === 4 ? year : `(?:19|20)${year}`}(?!\\d)`).test(heading);
}

/**
 * Analyze URL slug for keyword presence
 *
 * @param heading - The page's title and H1, which say whether a short name or a code is its subject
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

    const written = path.split('/').filter((s) => s.length > 0);
    // Without its file extension, which has no hyphen: `k.v.k.k-information` ends in a word
    const segments = written.map((s) => s.replace(/\.[a-z\d]{2,5}$/i, ''));
    const named = isNamedByPage(segments.at(-1) ?? '', heading);

    // Check for generic patterns
    for (const pattern of GENERIC_PATTERNS) {
      if (pattern.test(path) && !named) {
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

    // A name the heading repeats counts at the end of the path only: before it, two letters are mostly a language
    const hasDescriptiveSlug = named || isDateArchive(written, heading) || segments.some(isDescriptiveSlug);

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
    const shown = shownAddress(context);
    if (shown === undefined) return notMeasured('url-slug-keywords', NOT_SHOWN, { url }, 'not-applicable');
    const { address, subject } = shown;
    if (isVerificationFile(context)) {
      return pass('url-slug-keywords', 'A file that proves to Google who owns the site; Google gives it its name', { url });
    }
    const error = onErrorScreen('url-slug-keywords', context);
    if (error) return error;
    const analysis = analyzeSlug(address, `${$(DOCUMENT_TITLE).first().text()} ${$('h1').first().text()}`);

    const details = {
      url,
      ...(subject === 'Canonical URL' && { canonicalUrl: address }),
      ...(subject === 'Final URL' && { finalUrl: address }),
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
