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

    const own = resolveHreflangOut(context);
    const annotations = Object.entries(own);
    if (annotations.length === 0) {
      return pass('crawl-hreflang-reciprocity', 'No hreflang annotations on this page');
    }

    // The code this page has in its own set, when the set names it by another address
    const language = context.$('html').attr('lang')?.trim().toLowerCase();
    const ownCode = Object.keys(own).find((code) => code.toLowerCase() === language);
    const missingReturn: Array<{ code: string; target: string; namesInstead?: string }> = [];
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
        const instead = ownCode === undefined ? undefined : target.hreflangOut[ownCode];
        // Both sides name the same address for this page's language, and it is not this page's
        const alias = instead !== undefined && isSameUrl(site, instead, own[ownCode!]) && !isSameUrl(site, instead, targetUrl) ? instead : undefined;
        missingReturn.push({ code, target: targetUrl, ...(alias && { namesInstead: alias }) });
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
      const alias = missingReturn.find((entry) => entry.namesInstead)?.namesInstead;
      return warn(
        'crawl-hreflang-reciprocity',
        `${counted(missingReturn.length, 'hreflang target does', 'hreflang targets do')} not annotate this page in return${alias ? `; for ${ownCode} the set names ${alias}, not the address of this page` : ''}`,
        {
          missingReturn: missingReturn.slice(0, 10),
          hreflangCount: annotations.length,
          targetsCrawled: annotations.length - unknown,
          uncheckedTargets: unknown,
          recommendation: alias
            ? `Use one address for the ${ownCode} page: put the address this page is served at in the whole hreflang set, or serve and canonicalise the page at ${alias}.`
            : 'Add reciprocal hreflang annotations on the target pages pointing back at this URL.',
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
