import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { severalLanguages } from '../i18n/language-tag.js';
import { addressOf } from '../../site/groups.js';
import { incomingHreflang } from './site-page-utils.js';

/**
 * Rule: the other pages agree on this page's language
 *
 * One URL may stand for several regions of a language (`en`, `en-GB`,
 * `en-IE`), so only codes of different languages conflict.
 */
export const hreflangIncomingConflictRule = defineRule({
  id: 'crawl-hreflang-incoming-conflict',
  name: 'Conflicting Incoming Hreflang Annotations',
  description:
    'Checks that other crawled pages do not annotate this URL with hreflang codes of different languages',
  category: 'crawl',
  weight: 7,
  run: (context: AuditContext) => {
    const site = context.site;
    if (!site?.pages) {
      return notMeasured(
        'crawl-hreflang-incoming-conflict',
        'Comparing incoming hreflang annotations needs per-page crawl state - run with --crawl to build it', undefined, 'needs-crawl'
      );
    }

    const ownKey = site.normalize(context.url);

    const sourcesByCode = new Map<string, Set<string>>();
    for (const { source, code, repeated } of incomingHreflang(site, ownKey)) {
      if (source === ownKey || repeated) continue;
      const normalizedCode = code.trim().toLowerCase();
      if (!sourcesByCode.has(normalizedCode)) sourcesByCode.set(normalizedCode, new Set());
      sourcesByCode.get(normalizedCode)!.add(addressOf(site, source));
    }

    sourcesByCode.delete('x-default');

    if (sourcesByCode.size === 0) {
      return pass(
        'crawl-hreflang-incoming-conflict',
        'No other crawled page annotates this URL with hreflang',
        { incomingCodes: [] }
      );
    }

    if (sourcesByCode.size === 1) {
      const [code, sources] = Array.from(sourcesByCode.entries())[0];
      return pass(
        'crawl-hreflang-incoming-conflict',
        `Incoming hreflang annotations agree: this URL is "${code}"`,
        {
          incomingCodes: [code],
          sources: Array.from(sources).slice(0, 10),
        }
      );
    }

    // Several regions of one language, or one with and one without a region, is
    // allowed: i18n-hreflang-conflicting reads it so on the page that says it
    const codes = Array.from(sourcesByCode.keys());
    if (!severalLanguages(codes)) {
      return pass(
        'crawl-hreflang-incoming-conflict',
        `Incoming hreflang annotations agree on the language: this URL is ${codes.map((code) => `"${code}"`).join(', ')}`,
        {
          incomingCodes: codes,
          sources: Array.from(new Set(Array.from(sourcesByCode.values()).flatMap((sources) => Array.from(sources)))).slice(0, 10),
        }
      );
    }

    const conflicts = Array.from(sourcesByCode.entries()).map(([code, sources]) => ({
      hreflang: code,
      sources: Array.from(sources).slice(0, 5),
    }));

    return fail(
      'crawl-hreflang-incoming-conflict',
      `Other pages annotate this URL as ${sourcesByCode.size} hreflang codes of different languages: ${codes.join(', ')}`,
      {
        conflicts,
        impact:
          'Search engines receive contradictory signals about which language version this URL is, and may ignore the hreflang cluster entirely.',
        recommendation:
          'Give this URL one language on every page of the hreflang cluster; several regions of that language are fine.',
      }
    );
  },
});
