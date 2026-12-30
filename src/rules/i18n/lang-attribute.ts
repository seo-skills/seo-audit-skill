import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { isLanguageTag, isTwoLetterLanguage, isXDefault } from './language-tag.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { comparableUrl } from '../crawl/comparable-url.js';

/**
 * The language a page without `lang` gives itself elsewhere: `og:locale`, its
 * own hreflang code, or the first folder of its address (`/tr/`). Undefined
 * when none does, or two disagree. For an example in the advice, never a verdict.
 */
function statedLanguage(context: AuditContext): { code: string; from: string } | undefined {
  const { $ } = context;
  const url = finalUrlOf(context);
  const stated: Array<{ code: string; from: string }> = [];
  const add = (tag: string | undefined, from: string) => {
    const code = tag?.trim().toLowerCase().split(/[-_]/)[0];
    if (code && /^[a-z]{2}$/.test(code) && isTwoLetterLanguage(code)) stated.push({ code, from });
  };
  add($('meta[property="og:locale" i]').first().attr('content'), 'its og:locale');
  $('link[rel="alternate"][hreflang]').each((_, el) => {
    const code = $(el).attr('hreflang') ?? '';
    const href = $(el).attr('href') ?? '';
    if (href && !isXDefault(code) && URL.canParse(href, baseUrlOf(context)) && comparableUrl(new URL(href, baseUrlOf(context)).href) === comparableUrl(url)) add(code, 'its hreflang');
  });
  if (URL.canParse(url)) add(/^\/([a-z]{2})(?:[-_][a-z]{2})?(?:\/|$)/i.exec(new URL(url).pathname)?.[1], 'its address');
  return new Set(stated.map(({ code }) => code)).size === 1 ? stated[0] : undefined;
}

/** What to write, with the page's own language where it can be told: a copied `en` on a Turkish page is read aloud as English */
function advice(context: AuditContext): string {
  const stated = statedLanguage(context);
  return stated
    ? `Add the language the page is written in: <html lang="${stated.code}">, if ${stated.from} names it rightly`
    : 'Add the language the page is written in to <html>, such as lang="en", lang="tr" or lang="de"';
}

/**
 * Rule: Lang Attribute
 *
 * Checks that the <html> element has a valid lang attribute.
 * This is important for:
 * - Accessibility: Screen readers use it to select correct pronunciation
 * - SEO: Helps search engines understand page language
 * - Browser features: Auto-translation, spell-check, hyphenation
 *
 * Valid formats: "en", "en-US", "zh-Hans", "pt-BR", "es-419", "de-CH-1996", in any case
 * Reference: BCP 47 language tags (RFC 5646)
 */
export const langAttributeRule = defineRule({
  id: 'i18n-lang-attribute',
  name: 'Lang Attribute',
  description: 'Checks that the <html> element has a valid lang attribute',
  category: 'i18n',
  weight: 10,
  run: (context: AuditContext) => {
    const { $ } = context;
    const htmlElement = $('html');

    if (htmlElement.length === 0) {
      return fail('i18n-lang-attribute', 'No <html> element found in the document', {
        found: false,
      });
    }

    const lang = htmlElement.attr('lang');

    if (!lang) {
      return fail(
        'i18n-lang-attribute',
        'Missing lang attribute on <html> element',
        {
          found: true,
          hasLang: false,
          recommendation: advice(context),
        }
      );
    }

    const trimmedLang = lang.trim();

    if (!trimmedLang) {
      return fail('i18n-lang-attribute', 'The lang attribute on <html> is empty', {
        found: true,
        hasLang: true,
        empty: true,
        recommendation: advice(context),
      });
    }

    if (!isLanguageTag(trimmedLang)) {
      return warn(
        'i18n-lang-attribute',
        `Lang attribute "${trimmedLang}" may not be valid BCP 47 format`,
        {
          found: true,
          lang: trimmedLang,
          validFormat: false,
          examples: ['en', 'en-US', 'zh-Hans', 'pt-BR'],
        }
      );
    }

    return pass('i18n-lang-attribute', `HTML lang attribute set to "${trimmedLang}"`, {
      found: true,
      lang: trimmedLang,
      validFormat: true,
    });
  },
});
