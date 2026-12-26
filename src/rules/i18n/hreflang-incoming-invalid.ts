import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { redirectsTo } from '../../site/redirect-aliases.js';
import { isHreflangCode } from './language-tag.js';

export const hreflangIncomingInvalidRule = defineRule({
  id: 'i18n-hreflang-incoming-invalid',
  name: 'Hreflang to This Page Uses Invalid Codes',
  description:
    'Checks that hreflang annotations from other crawled pages targeting this URL use valid language/region codes',
  category: 'i18n',
  weight: 8,
  run: (context: AuditContext) => {
    const site = context.site;
    if (!site?.pages) {
      return notMeasured(
        'i18n-hreflang-incoming-invalid',
        'Validating incoming hreflang annotations needs per-page crawl state - run with --crawl to build it', undefined, 'needs-crawl'
      );
    }

    const ownKey = site.normalize(context.url);

    const invalid: Array<{ source: string; hreflang: string }> = [];
    let incomingCount = 0;
    for (const [sourceUrl, info] of site.pages) {
      // A URL that redirects repeats the annotations of the page it leads to
      if (sourceUrl === ownKey || redirectsTo(site, sourceUrl) !== undefined) continue;
      for (const [code, target] of Object.entries(info.hreflangOut)) {
        if (site.normalize(target) !== ownKey) continue;
        incomingCount++;
        if (!isHreflangCode(code.trim())) {
          invalid.push({ source: sourceUrl, hreflang: code });
        }
      }
    }

    if (invalid.length > 0) {
      return fail(
        'i18n-hreflang-incoming-invalid',
        `${invalid.length} incoming hreflang annotation(s) use invalid language/region codes`,
        {
          invalid: invalid.slice(0, 10),
          incomingCount,
          impact:
            'Annotations with invalid codes are ignored by search engines, so this page loses the declared cluster membership.',
          recommendation:
            'Fix the annotations on the source pages to use valid ISO 639-1 language codes with optional ISO 3166-1 Alpha-2 region codes (e.g. "en", "en-GB").',
        }
      );
    }

    return pass(
      'i18n-hreflang-incoming-invalid',
      incomingCount === 0
        ? 'No other crawled page annotates this URL with hreflang'
        : 'All incoming hreflang annotations use valid codes',
      { incomingCount }
    );
  },
});
