import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { resolveHreflangOut, lookupPage, isSameUrl } from './site-page-utils.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { counted } from '../count.js';

export const hreflangReciprocityRule = defineRule({
  id: 'crawl-hreflang-reciprocity',
  name: 'Hreflang Reciprocity',
  description:
    'Checks that crawled hreflang targets annotate this page in return (return tags)',
  category: 'crawl',
  weight: 6,
  run: (context: AuditContext) => {
    const site = context.site;
    if (!site?.pages) {
      return notMeasured(
        'crawl-hreflang-reciprocity',
        'Checking hreflang return tags needs per-page crawl state - run with --crawl to build it', undefined, 'needs-crawl'
      );
    }

    const annotations = Object.entries(resolveHreflangOut(context));
    if (annotations.length === 0) {
      return pass('crawl-hreflang-reciprocity', 'No hreflang annotations on this page');
    }

    const missingReturn: Array<{ code: string; target: string }> = [];
    let unknown = 0;
    for (const [code, targetUrl] of annotations) {
      const target = lookupPage(site, targetUrl);
      if (!target) {
        unknown++;
        continue;
      }
      const reciprocates = Object.values(target.hreflangOut).some((back) =>
        // A return link names the URL that served this page, or the one requested
        isSameUrl(site, back, finalUrlOf(context)) || isSameUrl(site, back, context.url)
      );
      if (!reciprocates) {
        missingReturn.push({ code, target: targetUrl });
      }
    }

    if (unknown === annotations.length) {
      return notMeasured(
        'crawl-hreflang-reciprocity',
        'None of the hreflang targets were crawled, so their return tags cannot be checked',
        { hreflangCount: annotations.length, targetsCrawled: 0 }
      );
    }

    if (missingReturn.length > 0) {
      return warn(
        'crawl-hreflang-reciprocity',
        `${counted(missingReturn.length, 'hreflang target does', 'hreflang targets do')} not annotate this page in return`,
        {
          missingReturn: missingReturn.slice(0, 10),
          hreflangCount: annotations.length,
          targetsCrawled: annotations.length - unknown,
          uncheckedTargets: unknown,
          recommendation:
            'Add reciprocal hreflang annotations on the target pages pointing back at this URL.',
        }
      );
    }

    return pass(
      'crawl-hreflang-reciprocity',
      'All crawled hreflang targets annotate this page in return',
      { hreflangCount: annotations.length, targetsCrawled: annotations.length - unknown, uncheckedTargets: unknown }
    );
  },
});
