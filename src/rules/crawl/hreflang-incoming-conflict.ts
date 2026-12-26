import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { redirectsTo } from '../../site/redirect-aliases.js';

export const hreflangIncomingConflictRule = defineRule({
  id: 'crawl-hreflang-incoming-conflict',
  name: 'Conflicting Incoming Hreflang Annotations',
  description:
    'Checks that other crawled pages do not annotate this URL with conflicting hreflang codes',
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
    for (const [sourceUrl, info] of site.pages) {
      // A URL that redirects repeats the annotations of the page it leads to
      if (sourceUrl === ownKey || redirectsTo(site, sourceUrl) !== undefined) continue;
      for (const [code, target] of Object.entries(info.hreflangOut)) {
        if (site.normalize(target) !== ownKey) continue;
        const normalizedCode = code.trim().toLowerCase();
        if (!sourcesByCode.has(normalizedCode)) sourcesByCode.set(normalizedCode, new Set());
        sourcesByCode.get(normalizedCode)!.add(sourceUrl);
      }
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

    const conflicts = Array.from(sourcesByCode.entries()).map(([code, sources]) => ({
      hreflang: code,
      sources: Array.from(sources).slice(0, 5),
    }));

    return fail(
      'crawl-hreflang-incoming-conflict',
      `Other pages annotate this URL with ${sourcesByCode.size} different hreflang codes`,
      {
        conflicts,
        impact:
          'Search engines receive contradictory signals about which language/region version this URL is, and may ignore the hreflang cluster entirely.',
        recommendation:
          'Make every page in the hreflang cluster annotate each member URL with the same single language/region code.',
      }
    );
  },
});
