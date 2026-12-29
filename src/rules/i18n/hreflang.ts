import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { isHreflangTag, withHeadBreakNote } from '../htmlval/head-source.js';
import { isHreflangCode, isXDefault } from './language-tag.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { counted } from '../count.js';
import { canonicalElsewhere, oncePerCrawl, pageOutcome } from '../../site/groups.js';
import { redirectsTo } from '../../site/redirect-aliases.js';
import { selfReference } from './self-reference.js';

interface HreflangTag {
  /** Language/region code */
  hreflang: string;
  /** Target URL */
  href: string;
}

interface HreflangIssue {
  /** Issue description */
  issue: string;
  /** Related hreflang value */
  hreflang?: string;
  /** Related URL */
  href?: string;
}

/**
 * Rule: Hreflang Tags
 *
 * Checks for proper hreflang implementation for international SEO.
 * Hreflang tells search engines which language/region version to show users.
 *
 * Requirements:
 * - Each page should have self-referencing hreflang; a page whose canonical is
 *   another address is looked for at that address (`self-reference.ts`)
 * - x-default is optional: `i18n-hreflang-x-default` says whether there is one
 * - All URLs should be absolute
 * - Language codes should be valid ISO 639-1
 * - Region codes should be valid ISO 3166-1 Alpha-2
 *
 * Sources: <link rel="alternate" hreflang="..."> or HTTP headers
 */
/** A path segment shaped like a language tag: de, fr, pt-BR, zh-Hant */
const LOCALE_SEGMENT = /^[a-z]{2}(?:-[a-z0-9]{2,4})?$/i;

/**
 * Internal links to this page's path under another locale prefix, as in
 * /en-US/docs/Web/HTML -> /fr/docs/Web/HTML. Only when the page's own first
 * segment matches its <html lang>, so /api/users and /app/users never read as
 * translations of each other. A link to the path with no prefix at all, the
 * default language of many sites, counts under `isUnprefixedVersion`.
 */
function findTranslationLinks(context: AuditContext): string[] {
  let page: URL;
  try {
    page = new URL(finalUrlOf(context));
  } catch {
    return [];
  }
  const [locale, ...rest] = page.pathname.split('/').filter(Boolean);
  const lang = context.$('html').attr('lang')?.trim().toLowerCase();
  if (!locale || !lang || !LOCALE_SEGMENT.test(locale) || rest.length === 0) return [];
  const remainder = rest.join('/').replace(/\/$/, '');

  const found = new Set<string>();
  const matchesLang = locale.toLowerCase() === lang;
  for (const link of context.links) {
    if (!link.isInternal) continue;
    let target: URL;
    try {
      target = new URL(link.href);
    } catch {
      continue;
    }
    const [otherLocale, ...otherRest] = target.pathname.split('/').filter(Boolean);
    if (target.pathname.replace(/\/$/, '') === `/${remainder}`) {
      if (isUnprefixedVersion(context, target, locale, remainder, matchesLang)) found.add(`${target.origin}${target.pathname}`);
      continue;
    }
    if (!matchesLang) continue;
    if (!otherLocale || otherLocale.toLowerCase() === locale.toLowerCase()) continue;
    if (!LOCALE_SEGMENT.test(otherLocale)) continue;
    if (otherRest.join('/').replace(/\/$/, '') !== remainder) continue;
    found.add(`${target.origin}${target.pathname}`);
  }
  return [...found];
}

/**
 * Whether /docs/a is the default-language version of this page, /de/docs/a.
 *
 * A folder can look like a language (/it/support for the IT department), so
 * the crawl has to show it: the unprefixed page answered, and the prefix is a
 * language, by this page's <html lang> or by a third version under another
 * prefix (/en/docs/a). Without a crawl nothing is claimed.
 */
function isUnprefixedVersion(context: AuditContext, target: URL, locale: string, remainder: string, matchesLang: boolean): boolean {
  const { site } = context;
  if (!site?.pages || !isHreflangCode(locale)) return false;
  const answered = (path: string) => {
    const key = site.normalize(`${target.origin}${path}`);
    const info = site.pages!.get(key);
    // An address that redirects, or names another page as canonical, is not a version of its own
    return info !== undefined && pageOutcome(info) === 'ok' && !info.notHtml && redirectsTo(site, key) === undefined && canonicalElsewhere(site, key) === undefined;
  };
  if (canonicalElsewhere(site, context.url) !== undefined || !answered(target.pathname)) return false;
  return matchesLang || localePrefixes(site).some((other) => other !== locale.toLowerCase() && answered(`/${other}/${remainder}`));
}

/** First path segments of the crawl's pages that are language codes, lower-cased */
const localePrefixes = oncePerCrawl((site) => {
  const found = new Set<string>();
  for (const url of site.pages?.keys() ?? []) {
    const first = URL.canParse(url) ? new URL(url).pathname.split('/')[1] : undefined;
    if (first && LOCALE_SEGMENT.test(first) && isHreflangCode(first)) found.add(first.toLowerCase());
  }
  return [...found];
});

const check = defineRule({
  id: 'i18n-hreflang',
  name: 'Hreflang Tags',
  description: 'Checks for hreflang link elements for international targeting',
  category: 'i18n',
  weight: 10,
  run: (context: AuditContext) => {
    const { $ } = context;
    const self = selfReference(context);
    const issues: HreflangIssue[] = [];
    const hreflangTags: HreflangTag[] = [];

    // Collect hreflang from link elements
    $('link[rel="alternate"][hreflang]').each((_, el) => {
      const $el = $(el);
      const hreflang = ($el.attr('hreflang') || '').trim();
      const href = $el.attr('href') || '';

      hreflangTags.push({ hreflang, href });
    });

    if (hreflangTags.length === 0) {
      // The HTTP Link header is an equally valid place for hreflang.
      if ((context.headers['link'] ?? '').toLowerCase().includes('hreflang')) {
        return pass('i18n-hreflang', 'Hreflang is declared in the HTTP Link header, not in the HTML', {
          count: 0,
          method: 'header',
        });
      }

      // Whether the site has other languages cannot be known from one page,
      // but a link to this same path under another locale shows that it does.
      const translationLinks = findTranslationLinks(context);
      if (translationLinks.length > 0) {
        return warn(
          'i18n-hreflang',
          `Page links to ${counted(translationLinks.length, 'other-language version')} of itself but declares no hreflang in the HTML or HTTP headers`,
          {
            count: 0,
            translationLinks: translationLinks.slice(0, 10),
            note: 'Ignore if hreflang is declared in the XML sitemap, which this rule does not read',
            recommendation:
              'Add <link rel="alternate" hreflang="..."> for every language version, including this page itself',
          }
        );
      }

      return pass('i18n-hreflang', 'No hreflang tags found, and no links to other-language versions of this page', {
        count: 0,
        note: 'Add hreflang tags if you have multi-language or regional versions',
      });
    }

    // Validate each hreflang tag
    let hasSelfReference = false;
    let selfIsXDefault = false;
    let hasXDefault = false;
    const seenLanguages = new Set<string>();
    // Codes are case-insensitive: en-GB and en-gb are one code
    const seenCodes = new Set<string>();

    for (const tag of hreflangTags) {
      const { hreflang, href } = tag;

      // Check for empty values
      if (!hreflang) {
        issues.push({ issue: 'Empty hreflang attribute', href });
        continue;
      }

      if (!href) {
        issues.push({ issue: 'Empty href attribute', hreflang });
        continue;
      }

      // Check for x-default
      if (isXDefault(hreflang)) {
        hasXDefault = true;
        if (self?.names(href)) selfIsXDefault = true;
        continue;
      }

      // Validate the code: a language, then an optional script and region (`language-tag.ts`)
      if (!isHreflangCode(hreflang)) {
        issues.push({
          issue: `Invalid hreflang format: "${hreflang}"`,
          hreflang,
          href,
        });
      }

      // Check for duplicate language codes
      const code = hreflang.toLowerCase();
      if (seenCodes.has(code)) {
        issues.push({
          issue: `Duplicate hreflang: "${hreflang}"`,
          hreflang,
        });
      }
      seenCodes.add(code);
      seenLanguages.add(hreflang);

      // Check for absolute URLs
      if (href && !href.startsWith('http://') && !href.startsWith('https://')) {
        issues.push({
          issue: 'Hreflang href should be absolute URL',
          hreflang,
          href,
        });
      }

      // Check for self-reference
      if (self?.names(href)) hasSelfReference = true;
    }

    // Check for missing self-reference
    if (!hasSelfReference) {
      const subject = self?.canonicalElsewhere ? `This page's canonical address (${self.canonicalElsewhere})` : 'This page';
      const lang = $('html').attr('lang')?.trim() ?? '';
      // Its code is named only when the page states it and no other entry has it
      const own = isHreflangCode(lang) && !isXDefault(lang) && !seenCodes.has(lang.toLowerCase()) ? `hreflang="${lang}"` : 'an hreflang entry';
      issues.push({
        issue: selfIsXDefault
          ? `${subject} is listed only as x-default; add ${own} for its own language too`
          : self?.canonicalElsewhere
          ? `${subject} is missing from the hreflang set`
          : 'Missing self-referencing hreflang for current page',
      });
    }

    if (issues.length === 0) {
      return pass('i18n-hreflang', `Found ${hreflangTags.length} valid hreflang tags`, {
        count: hreflangTags.length,
        languages: Array.from(seenLanguages),
        hasXDefault,
        hasSelfReference,
      });
    }

    // Determine severity based on issue types
    const hasCriticalIssues = issues.some(
      (i) =>
        i.issue.includes('Empty') ||
        i.issue.includes('Invalid') ||
        i.issue.includes('Duplicate')
    );

    if (hasCriticalIssues) {
      return fail('i18n-hreflang', `Found ${counted(issues.length, 'hreflang issue')}`, {
        count: hreflangTags.length,
        issues: issues.slice(0, 10),
        totalIssues: issues.length,
      });
    }

    return warn('i18n-hreflang', `Found ${counted(issues.length, 'hreflang recommendation')}`, {
      count: hreflangTags.length,
      issues: issues.slice(0, 10),
      totalIssues: issues.length,
    });
  },
});

/** A note when the tag is written after something that closed <head> early */
export const hreflangRule = withHeadBreakNote(check, isHreflangTag, 'hreflang tag');
