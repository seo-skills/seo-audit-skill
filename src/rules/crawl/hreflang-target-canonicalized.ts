import type { AuditContext, SiteContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { isSameUrl, lookupPage, resolveHreflangOut } from './site-page-utils.js';
import { pageOutcome } from '../../site/groups.js';
import { observedRedirectEnd } from '../../site/first-hops.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { judgeRobotsTargets, TARGET_AGENT } from '../../crawler/robots.js';
import { counted, every } from '../count.js';

const ID = 'crawl-hreflang-target-canonicalized';
const LISTED = 10;

/**
 * Whether the crawl saw this target redirect to another page: its fetch
 * ended on another page key, or the first response the crawl recorded for
 * this exact URL points elsewhere. A hop between two forms of one page key
 * (`/de` to `/de/`) is not a redirect here, since targets and canonicals are
 * compared by page key.
 */
function redirectsElsewhere(site: SiteContext, url: string): boolean {
  if (site.redirectTargetByUrl?.has(site.normalize(url))) return true;
  const end = observedRedirectEnd(site, url);
  return !!end && end.hops > 0 && !isSameUrl(site, end.finalUrl, url);
}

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
 * `i18n-hreflang-to-non-canonical`, a target that redirects (or loops) to
 * `i18n-hreflang-to-redirect`, one that answered 4xx or 5xx to
 * `i18n-hreflang-to-broken`, and one robots.txt keeps the crawl from to
 * `crawl-hreflang-to-disallowed`, which judges it with the same reading.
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

    // The page itself, under the URL it was asked for or the one that served it
    const self = (target: string) => isSameUrl(site, target, finalUrlOf(context)) || isSameUrl(site, target, context.url);
    const annotations = Object.entries(resolveHreflangOut(context)).filter(([, target]) => !self(target));
    if (annotations.length === 0) {
      return notMeasured(ID, 'No hreflang annotations to other pages', undefined, 'not-applicable');
    }

    const flagged: Array<{ hreflang: string; url: string; canonical: string }> = [];
    const unread: string[] = [];
    let redirecting = 0;
    let failed = 0;
    for (const [hreflang, url] of annotations) {
      if (redirectsElsewhere(site, url)) {
        redirecting++;
        continue;
      }
      const target = lookupPage(site, url);
      // Fetched and answered with an error, or looped: known, and not a page
      if (target && pageOutcome(target) === 'error') {
        failed++;
        continue;
      }
      if (!target || pageOutcome(target) !== 'ok') {
        unread.push(url);
        continue;
      }
      if (target.canonical && !isSameUrl(site, target.canonical, url)) {
        flagged.push({ hreflang, url, canonical: target.canonical });
      }
    }

    // Why the crawl could not read the rest: the run's robots.txt reading,
    // as crawl-hreflang-to-disallowed judges the same targets
    const robots = unread.length > 0 && !context.staging ? judgeRobotsTargets(context, unread, TARGET_AGENT) : undefined;
    const robotsBlocked = robots?.kind === 'judged' ? robots.blocked.length : 0;
    const otherOrigin = robots?.kind === 'judged' ? robots.skipped : 0;
    const notCrawled = unread.length - robotsBlocked - otherOrigin;

    const checked = annotations.length - redirecting - failed - unread.length;
    const details = {
      checked,
      ...(notCrawled > 0 && { notCrawled }),
      ...(otherOrigin > 0 && { otherOrigin }),
      ...(robotsBlocked > 0 && { robotsBlocked }),
      ...(redirecting > 0 && { redirecting }),
      ...(failed > 0 && { failed }),
    };
    if (checked === 0) {
      if (notCrawled + otherOrigin === 0) {
        return notMeasured(
          ID,
          'Every hreflang target redirects, answers with an error or is disallowed by robots.txt; i18n-hreflang-to-redirect, i18n-hreflang-to-broken and crawl-hreflang-to-disallowed report those',
          details,
          'not-applicable'
        );
      }
      return notMeasured(ID, 'None of the hreflang targets was crawled, so their canonicals are unknown', details, 'could-not-verify');
    }
    if (flagged.length === 0) {
      return pass(ID, `${every(checked, 'crawled hreflang target')} ${checked === 1 ? 'is its' : 'are their'} own canonical`, details);
    }
    const first = flagged[0];
    return warn(
      ID,
      `${counted(flagged.length, 'hreflang target names', 'hreflang targets name')} another URL as canonical${flagged.length > 1 ? '; first, ' : ': '}${first.hreflang} points at ${first.url}, which names ${first.canonical}`,
      {
        ...details,
        flagged: flagged.slice(0, LISTED),
        recommendation: 'Point each hreflang annotation at the URL its page names as canonical.',
      }
    );
  },
});
