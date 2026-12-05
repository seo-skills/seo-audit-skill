import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { isSameUrl, lookupPage, resolveHreflangOut } from './site-page-utils.js';
import { pageOutcome } from '../../site/groups.js';

const ID = 'crawl-hreflang-target-canonicalized';
const LISTED = 10;

/**
 * Rule: hreflang targets are the URLs their own pages call canonical
 *
 * Google asks for hreflang to point at the canonical URL of each language
 * version (Google Search Central, "Tell Google about localized versions of
 * your page"). When a target's page names a different URL as canonical, the
 * annotation points at a URL Google folds into another one, and the pair may
 * not be read as alternates.
 *
 * Reads each target's canonical from the crawl records, so only targets the
 * crawl fetched can be judged. The page's annotation of itself is left to
 * `i18n-hreflang-to-non-canonical`.
 */
export const hreflangTargetCanonicalizedRule = defineRule({
  id: ID,
  name: 'Hreflang Targets Are Canonical',
  description: 'Checks that each hreflang target does not name a different URL as its canonical',
  category: 'crawl',
  weight: 5,
  advisory: true,
  run: (context: AuditContext) => {
    const site = context.site;
    if (!site?.pages) {
      return notMeasured(ID, "Reading each hreflang target's canonical needs the crawl - run with --crawl", undefined, 'needs-crawl');
    }

    const annotations = Object.entries(resolveHreflangOut(context)).filter(([, target]) => !isSameUrl(site, target, context.url));
    if (annotations.length === 0) {
      return notMeasured(ID, 'No hreflang annotations to other pages', undefined, 'not-applicable');
    }

    const flagged: Array<{ hreflang: string; url: string; canonical: string }> = [];
    let unknown = 0;
    for (const [hreflang, url] of annotations) {
      const target = lookupPage(site, url);
      if (!target || pageOutcome(target) !== 'ok') {
        unknown++;
        continue;
      }
      if (target.canonical && !isSameUrl(site, target.canonical, url)) {
        flagged.push({ hreflang, url, canonical: target.canonical });
      }
    }

    const checked = annotations.length - unknown;
    if (checked === 0) {
      return notMeasured(ID, 'None of the hreflang targets was crawled, so their canonicals are unknown', { notCrawled: unknown }, 'could-not-verify');
    }
    const details = { checked, ...(unknown > 0 && { notCrawled: unknown }) };
    if (flagged.length === 0) {
      return pass(ID, `All ${checked} crawled hreflang target(s) are their own canonical`, details);
    }
    const first = flagged[0];
    return warn(
      ID,
      `${flagged.length} hreflang target(s) name another URL as canonical; first, ${first.hreflang} points at ${first.url}, which names ${first.canonical}`,
      {
        ...details,
        flagged: flagged.slice(0, LISTED),
        recommendation: 'Point each hreflang annotation at the URL its page names as canonical.',
      }
    );
  },
});
