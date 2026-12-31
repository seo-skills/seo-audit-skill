import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { addressOf } from '../../site/groups.js';
import { getOwnPageInfo, incomingHreflang } from './site-page-utils.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { judgeRobotsTargets, STAGING_NOT_APPLICABLE, TARGET_AGENT } from '../../crawler/robots.js';
import { counted } from '../count.js';

export const hreflangDisallowedTargetRule = defineRule({
  id: 'crawl-hreflang-disallowed-target',
  name: 'Hreflang Points at a Robots-Blocked Page',
  description: 'Checks that no other page points hreflang annotations at this robots.txt-disallowed page',
  category: 'crawl',
  weight: 7,
  run: (context: AuditContext) => {
    const site = context.site;
    if (!site?.pages) {
      return notMeasured(
        'crawl-hreflang-disallowed-target',
        'Checking incoming hreflang needs per-page crawl state - run with --crawl to build it', undefined, 'needs-crawl'
      );
    }

    if (context.staging) {
      return notMeasured('crawl-hreflang-disallowed-target', STAGING_NOT_APPLICABLE, undefined, 'not-applicable');
    }

    // Whether this page is disallowed, as Googlebot reads robots.txt, at the
    // URL requested and the one that served it, each where the site's
    // robots.txt governs it: a start URL that landed on the bare name is
    // judged there, a page that redirected off the site at the URL asked
    // for. The crawl's record holds the crawler's own answer, under its own
    // name
    const robots = judgeRobotsTargets(context, new Set([context.url, finalUrlOf(context)]), TARGET_AGENT);
    if (robots.kind === 'unverified') {
      return notMeasured('crawl-hreflang-disallowed-target', robots.message, undefined, 'could-not-verify');
    }
    if (robots.kind === 'judged' && robots.judged === 0) {
      return notMeasured(
        'crawl-hreflang-disallowed-target',
        "This page is on another origin than the site's robots.txt governs",
        undefined,
        'not-applicable'
      );
    }

    if (robots.kind === 'judged') {
      if (robots.blocked.length === 0) {
        return pass('crawl-hreflang-disallowed-target', 'Page is not disallowed by robots.txt');
      }
    } else {
      // No robots.txt reading on this page (a context built by hand): the
      // crawl's own record is all there is
      const own = getOwnPageInfo(context);
      if (!own) {
        return notMeasured(
          'crawl-hreflang-disallowed-target',
          'This page has no crawl record, so its robots.txt state is unknown'
        );
      }
      if (!own.disallowed) {
        return pass(
          'crawl-hreflang-disallowed-target',
          'Page is not disallowed by robots.txt'
        );
      }
    }

    // Annotations may name the URL requested or the one that served it
    const ownKeys = new Set([site.normalize(context.url), site.normalize(finalUrlOf(context))]);
    const sources = new Set([...ownKeys].flatMap((key) => incomingHreflang(site, key).map(({ source }) => source)));
    const referring = [...sources].filter((source) => !ownKeys.has(source));

    if (referring.length > 0) {
      return fail(
        'crawl-hreflang-disallowed-target',
        `Page is disallowed by robots.txt but ${counted(referring.length, 'crawled page')} ${referring.length === 1 ? 'points' : 'point'} hreflang annotations at it`,
        {
          referringPages: referring.slice(0, 10).map((source) => addressOf(site, source)),
          referringCount: referring.length,
          impact:
            'Crawlers cannot fetch this page, so its hreflang return tags are never seen and the cluster may be ignored.',
          recommendation:
            'Remove the robots.txt disallow for this URL, or remove the hreflang annotations pointing at it.',
        }
      );
    }

    return pass(
      'crawl-hreflang-disallowed-target',
      'Page is disallowed but no crawled page points hreflang annotations at it'
    );
  },
});
