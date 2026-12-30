import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { lookupPage, resolveHreflangOut } from './site-page-utils.js';
import { judgeRobotsTargets, STAGING_NOT_APPLICABLE, TARGET_AGENT } from '../../crawler/robots.js';
import { counted } from '../count.js';

export const hreflangToDisallowedRule = defineRule({
  id: 'crawl-hreflang-to-disallowed',
  name: 'Hreflang To Disallowed URLs',
  description: 'Checks that outgoing hreflang annotations do not point to robots.txt-disallowed URLs',
  category: 'crawl',
  weight: 7,
  run: (context: AuditContext) => {
    const site = context.site;
    if (!site?.pages) {
      return notMeasured(
        'crawl-hreflang-to-disallowed',
        'Checking hreflang targets needs per-page crawl state - run with --crawl to build it', undefined, 'needs-crawl'
      );
    }

    const annotations = Object.entries(resolveHreflangOut(context));
    if (annotations.length === 0) {
      return pass('crawl-hreflang-to-disallowed', 'No hreflang annotations on this page');
    }

    if (context.staging) {
      return notMeasured('crawl-hreflang-to-disallowed', STAGING_NOT_APPLICABLE, undefined, 'not-applicable');
    }

    // Each target judged against robots.txt as Googlebot reads it, crawled
    // or not; a target on another origin is that host's to govern
    const robots = judgeRobotsTargets(context, annotations.map(([, url]) => url), TARGET_AGENT);
    if (robots.kind === 'unverified') {
      return notMeasured('crawl-hreflang-to-disallowed', robots.message, undefined, 'could-not-verify');
    }
    if (robots.kind === 'judged') {
      if (robots.judged === 0) {
        return notMeasured(
          'crawl-hreflang-to-disallowed',
          "Every hreflang target is on another origin, which this site's robots.txt does not govern",
          { hreflangCount: annotations.length },
          'not-applicable'
        );
      }
      const blocked = new Set(robots.blocked.map((entry) => entry.url));
      const flaggedTargets = annotations.filter(([, url]) => blocked.has(url)).map(([code, url]) => ({ code, url }));
      if (flaggedTargets.length > 0) {
        return fail(
          'crawl-hreflang-to-disallowed',
          `${counted(flaggedTargets.length, 'hreflang annotation points to a URL', 'hreflang annotations point to URLs')} robots.txt disallows`,
          {
            flagged: flaggedTargets.slice(0, 10),
            hreflangCount: annotations.length,
            otherOriginTargets: robots.skipped,
            impact:
              'Crawlers are told not to fetch the hreflang target, so the return annotation there cannot be confirmed and the cluster may be ignored.',
            recommendation:
              'Remove the robots.txt disallow for the hreflang targets, or drop the annotations pointing at them.',
          }
        );
      }
      return pass('crawl-hreflang-to-disallowed', 'No hreflang annotation points to a disallowed URL', {
        hreflangCount: annotations.length,
        otherOriginTargets: robots.skipped,
      });
    }

    // No robots.txt reading on this page (a context built by hand): the
    // crawl's own records are all there is
    const flagged: Array<{ code: string; url: string }> = [];
    let unknown = 0;
    for (const [code, targetUrl] of annotations) {
      const target = lookupPage(site, targetUrl);
      if (!target) {
        unknown++;
        continue;
      }
      if (target.disallowed) {
        flagged.push({ code, url: targetUrl });
      }
    }

    if (flagged.length > 0) {
      return fail(
        'crawl-hreflang-to-disallowed',
        `${counted(flagged.length, 'hreflang annotation points to a URL', 'hreflang annotations point to URLs')} robots.txt disallows`,
        {
          flagged: flagged.slice(0, 10),
          hreflangCount: annotations.length,
          impact:
            'Crawlers are told not to fetch the hreflang target, so the return annotation there cannot be confirmed and the cluster may be ignored.',
          recommendation:
            'Remove the robots.txt disallow for the hreflang targets, or drop the annotations pointing at them.',
        }
      );
    }

    if (unknown === annotations.length) {
      return notMeasured(
        'crawl-hreflang-to-disallowed',
        'None of the hreflang targets were crawled, so their robots.txt state is unknown',
        { hreflangCount: annotations.length }
      );
    }

    return pass(
      'crawl-hreflang-to-disallowed',
      'No hreflang annotation points to a disallowed URL',
      { hreflangCount: annotations.length, uncheckedTargets: unknown }
    );
  },
});
