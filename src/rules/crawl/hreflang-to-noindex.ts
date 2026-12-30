import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { lookupPage, resolveHreflangOut } from './site-page-utils.js';
import { counted } from '../count.js';
import { pageOutcome } from '../../site/groups.js';

export const hreflangToNoindexRule = defineRule({
  id: 'crawl-hreflang-to-noindex',
  name: 'Hreflang To Noindex URLs',
  description: 'Checks that outgoing hreflang annotations do not point to noindex URLs',
  category: 'crawl',
  weight: 8,
  run: (context: AuditContext) => {
    const site = context.site;
    if (!site?.pages) {
      return notMeasured(
        'crawl-hreflang-to-noindex',
        'Checking hreflang targets needs per-page crawl state - run with --crawl to build it', undefined, 'needs-crawl'
      );
    }

    const annotations = Object.entries(resolveHreflangOut(context));
    if (annotations.length === 0) {
      return pass('crawl-hreflang-to-noindex', 'No hreflang annotations on this page');
    }

    const flagged: Array<{ code: string; url: string }> = [];
    let unknown = 0;
    let self = 0;
    const own = site.normalize(context.url);
    for (const [code, targetUrl] of annotations) {
      // This page's own noindex is i18n-hreflang-to-noindex's finding
      if (site.normalize(targetUrl) === own) {
        self++;
        continue;
      }
      const target = lookupPage(site, targetUrl);
      // The noindex of an error page, or of the page bot protection sends, is not the target's own
      if (!target || pageOutcome(target) !== 'ok') {
        unknown++;
        continue;
      }
      if (target.noindex) {
        flagged.push({ code, url: targetUrl });
      }
    }

    if (flagged.length > 0) {
      return fail(
        'crawl-hreflang-to-noindex',
        `${counted(flagged.length, 'hreflang annotation points to a noindex URL', 'hreflang annotations point to noindex URLs')}`,
        {
          flagged: flagged.slice(0, 10),
          hreflangCount: annotations.length,
          targetsCrawled: annotations.length - unknown,
          impact:
            'Hreflang asks search engines to serve a URL that asks not to be indexed, so the localized cluster can break down.',
          recommendation:
            'Remove noindex from the hreflang targets, or drop the annotations pointing at them.',
        }
      );
    }

    if (self === annotations.length) {
      return notMeasured(
        'crawl-hreflang-to-noindex',
        'Every hreflang annotation points to this page itself, so there is no other target to check',
        { hreflangCount: annotations.length, targetsCrawled: self },
        'not-applicable'
      );
    }

    if (unknown + self === annotations.length) {
      return notMeasured(
        'crawl-hreflang-to-noindex',
        'None of the other hreflang targets were read (not crawled, or no page came back), so whether they are noindex is unknown',
        { hreflangCount: annotations.length, targetsCrawled: self }
      );
    }

    return pass('crawl-hreflang-to-noindex', 'No hreflang annotation points to a noindex URL', {
      hreflangCount: annotations.length,
      targetsCrawled: annotations.length - unknown,
      uncheckedTargets: unknown,
    });
  },
});
