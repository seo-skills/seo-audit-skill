import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { addressOf, pageStatus } from '../../site/groups.js';
import { redirectsTo } from '../../site/redirect-aliases.js';
import { incomingHreflang } from '../crawl/site-page-utils.js';
import { isTrackingParam } from '../url/tracking-params.js';
import { hasNoHreflangCode, isCountryCode, isHreflangCode, isTwoLetterLanguage, languageName, meansLanguage } from './language-tag.js';

/** Bokmål (`nb`) and Nynorsk (`nn`) are both Norwegian (`no`), and not each other */
const NORWEGIAN = new Set(['nb', 'nn']);
const sameLanguage = (a: string, b: string): boolean =>
  a === b || (a === 'no' && NORWEGIAN.has(b)) || (b === 'no' && NORWEGIAN.has(a));

/** `pt` of `pt-BR` and of `pt_BR`: the underscore is i18n-lang-attribute's finding */
const primaryOf = (tag: string): string => tag.split(/[-_]/)[0]!;

/** A URL's parameters but those that only say where a visit came from, in one order */
function parametersOf(url: URL): string {
  return [...url.searchParams]
    .filter(([name]) => !isTrackingParam(name))
    .map(([name, value]) => `${name}=${value}`)
    .sort()
    .join('&');
}

/**
 * The codes other pages of the crawl give this address, and the first page that
 * gives each. None for an address that redirects, which hreflang-to-redirect
 * reports, or that answered with an error: the language there is not a version's.
 */
function codesFromOthers(context: AuditContext): Map<string, string> {
  const codes = new Map<string, string>();
  const { site } = context;
  if (!site?.pages || context.statusCode !== 200 || redirectsTo(site, context.url) !== undefined) return codes;
  for (const { source, code, repeated } of incomingHreflang(site, finalUrlOf(context))) {
    const written = code.trim().toLowerCase();
    if (repeated || written === 'x-default' || codes.has(written) || pageStatus(site.pages.get(source)!) !== 200) continue;
    codes.set(written, addressOf(site, source));
  }
  return codes;
}

/** `eu` is Basque, `uk` Ukrainian and `se` Northern Sami: a code without a region that somebody may have taken for one */
const readsAsRegion = (code: string): boolean => code === 'eu' || code === 'uk' || isCountryCode(code);

/**
 * Rule: Hreflang Lang Mismatch
 *
 * Checks if the page's <html lang="..."> attribute matches the hreflang
 * self-reference language code.
 *
 * When the lang attribute says "en" but the hreflang self-reference says "de",
 * search engines receive conflicting signals about the page language. This can
 * cause the wrong language version to appear in search results.
 *
 * Comparison is done on the primary language subtag, so "en-US" matches
 * hreflang "en" and vice versa.
 *
 * A page that does not list itself is held to the codes other pages of the
 * crawl give it, and warns when none of them is its language. Codes that name no
 * language (`cn`, `us`) are left to i18n-hreflang-incoming-invalid.
 */
export const hreflangLangMismatchRule = defineRule({
  id: 'i18n-hreflang-lang-mismatch',
  name: 'Hreflang Lang Mismatch',
  description: 'Checks if page lang attribute matches hreflang self-reference language code',
  category: 'i18n',
  weight: 8,
  run: (context: AuditContext) => {
    const { $ } = context;
    // Resolve against the document's base; compare with the URL that served
    // the page, which is what a self-reference names after a redirect
    const url = finalUrlOf(context);
    const base = baseUrlOf(context);

    const htmlLang = ($('html').attr('lang') || '').trim().toLowerCase();
    const hreflangElements = $('link[rel="alternate"][hreflang]');

    const fromOthers = (): RuleResult | null => {
      if (!htmlLang) return null;
      const codes = codesFromOthers(context);
      const primary = primaryOf(htmlLang);
      if (hasNoHreflangCode(primary) || [...codes.keys()].some((code) => sameLanguage(primary, primaryOf(code)))) return null;
      const valid = [...codes].filter(([code]) => isHreflangCode(code));
      if (valid.length === 0 || valid.some(([code]) => meansLanguage(primary, primaryOf(code)))) return null;
      const [code, source] = valid[0]!;
      const name = languageName(primaryOf(code));
      const langIsCode = primary.length === 2 && isTwoLetterLanguage(primary);
      return warn(
        'i18n-hreflang-lang-mismatch',
        `Other pages give this page the hreflang “${code}”${name ? ` (“${name}”)` : ''}, but its HTML lang is “${htmlLang}”; first, ${source}`,
        {
          htmlLang,
          hreflangLang: code,
          langPrimary: primary,
          hreflangPrimary: primaryOf(code),
          match: false,
          hasSelfReference: false,
          incomingCodes: [...codes.keys()],
          source,
          recommendation: !langIsCode ? `Correct the html lang: “${htmlLang}” is not written with a two-letter language code (ISO 639-1). If the page is in ${name ?? `“${code}”`}, write lang="${primaryOf(code)}"; the hreflang is then right. If “${htmlLang}” is the language of the page, change the hreflang instead.` : `If the page is in “${primary}”, change hreflang="${code}" to a code that starts with "${primary}" on every page that links to it, and add the same entry to the page itself. If it is not, correct its html lang.${
            readsAsRegion(code) ? ` hreflang="${code}" names a language${name ? `, ${name}` : ''}, and never a region: for a region, write the language and a country, as in "en-GB", one entry for each country, or "${primary}" alone.` : ''
          }`,
        }
      );
    };

    if (hreflangElements.length === 0) {
      return fromOthers() ?? pass('i18n-hreflang-lang-mismatch', 'No hreflang tags found, no mismatch possible', {
        hasHreflang: false,
      });
    }

    if (!htmlLang) {
      return pass(
        'i18n-hreflang-lang-mismatch',
        'No html lang attribute set, cannot compare with hreflang',
        {
          hasHreflang: true,
          hasLang: false,
        }
      );
    }

    // Find the hreflang entry that points to the current page (self-reference)
    let currentUrl: URL;
    try {
      currentUrl = new URL(url);
    } catch {
      return pass('i18n-hreflang-lang-mismatch', 'Cannot parse current URL for comparison', {
        url,
      });
    }

    // The codes given to this address with its parameters, and to the same path
    // without any. `/about?language=es` is another page than `/about`
    const exact: string[] = [];
    const bare: string[] = [];
    /** The codes given to other addresses */
    const others: string[] = [];
    const ownParameters = parametersOf(currentUrl);

    for (const el of hreflangElements.toArray()) {
      const $el = $(el);
      const hreflang = ($el.attr('hreflang') || '').trim().toLowerCase();
      const href = ($el.attr('href') || '').trim();

      if (!href || !hreflang || hreflang === 'x-default') continue;

      try {
        const hrefUrl = new URL(href, base);
        if (
          hrefUrl.host === currentUrl.host &&
          hrefUrl.pathname === currentUrl.pathname
        ) {
          const parameters = parametersOf(hrefUrl);
          if (parameters === ownParameters) exact.push(hreflang);
          else if (parameters === '') bare.push(hreflang);
        } else others.push(hreflang);
      } catch {
        // Invalid URL, skip
      }
    }

    const langPrimary = primaryOf(htmlLang);
    // `/?setLang=en` shows the English version, which hreflang names at another
    // address, under that of the Turkish one: no tag speaks of this address
    const isAnotherVersion =
      exact.length === 0 && !bare.some((code) => sameLanguage(langPrimary, primaryOf(code))) && others.some((code) => sameLanguage(langPrimary, primaryOf(code)));
    const codes = exact.length > 0 ? exact : isAnotherVersion ? [] : bare;
    const selfReferenceHreflang = codes.find((code) => sameLanguage(langPrimary, primaryOf(code))) ?? codes.at(-1);

    if (selfReferenceHreflang === undefined) {
      return fromOthers() ?? pass(
        'i18n-hreflang-lang-mismatch',
        'No hreflang self-reference found, cannot compare with lang attribute',
        {
          hasHreflang: true,
          hasLang: true,
          htmlLang,
          hasSelfReference: false,
        }
      );
    }

    const hreflangPrimary = primaryOf(selfReferenceHreflang);

    if (sameLanguage(langPrimary, hreflangPrimary)) {
      return pass(
        'i18n-hreflang-lang-mismatch',
        `HTML lang "${htmlLang}" matches hreflang self-reference "${selfReferenceHreflang}"`,
        {
          htmlLang,
          hreflangLang: selfReferenceHreflang,
          primaryLanguage: langPrimary,
          match: true,
        }
      );
    }

    return warn(
      'i18n-hreflang-lang-mismatch',
      `HTML lang "${htmlLang}" does not match hreflang self-reference "${selfReferenceHreflang}"`,
      {
        htmlLang,
        hreflangLang: selfReferenceHreflang,
        langPrimary,
        hreflangPrimary,
        match: false,
        recommendation:
          'Ensure the html lang attribute and hreflang self-reference use the same primary language code',
      }
    );
  },
});
