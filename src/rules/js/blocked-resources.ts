import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { counted } from '../count.js';
import { judgeAgainstRobots, parseRobotsTxt, robotsSnapshotOf, TARGET_AGENT } from '../../crawler/robots.js';

/**
 * Scripts that draw nothing on the page: what Cloudflare adds under its own
 * path, which it advises to keep crawlers out of, and the file with which a
 * shop platform loads its checkout ahead of time.
 */
const DRAWS_NOTHING = /^\/cdn-cgi\/|^\/checkouts\/internal\/preloads\.js$/;

/**
 * Rule: Blocked JS Resources
 *
 * Checks if the page loads JavaScript from paths that might be blocked
 * by robots.txt. When search engines cannot fetch JS resources, they
 * cannot properly render the page, leading to incomplete indexing.
 *
 * Read as Googlebot reads robots.txt: its own group before `*`, and the
 * longest matching pattern, so an Allow can open a file under a Disallow.
 * A file loaded by several tags is one file.
 */
export const blockedResourcesRule = defineRule({
  id: 'js-blocked-resources',
  name: 'Blocked JavaScript Resources',
  description: 'Checks if JavaScript resources may be blocked by robots.txt',
  category: 'js',
  weight: 7,
  run: async (context: AuditContext) => {
    const robotsTxtContent = context.robotsTxtContent;

    if (!robotsTxtContent) {
      return pass(
        'js-blocked-resources',
        'No robots.txt available to check for blocked JS resources'
      );
    }

    const snapshot = robotsSnapshotOf(context);
    const disallowCount = parseRobotsTxt(robotsTxtContent).flatMap((group) => group.rules).filter((rule) => !rule.allow).length;

    if (!snapshot || disallowCount === 0) {
      return pass(
        'js-blocked-resources',
        'No Disallow rules found in robots.txt',
        { disallowCount: 0 }
      );
    }

    // Collect all script sources
    const scriptSources: string[] = [];
    context.$('script[src]').each((_, el) => {
      const src = context.$(el).attr('src');
      if (src) {
        scriptSources.push(src);
      }
    });

    if (scriptSources.length === 0) {
      return pass(
        'js-blocked-resources',
        'No external script sources found on the page',
        { scriptCount: 0 }
      );
    }

    // Check each script source against robots.txt Disallow patterns
    const blockedScripts = new Set<string>();
    const pageUrl = new URL(finalUrlOf(context));

    for (const src of scriptSources) {
      try {
        // Resolve relative URLs against the page URL
        const scriptUrl = new URL(src, baseUrlOf(context));

        // Only check scripts on the same domain
        if (scriptUrl.hostname !== pageUrl.hostname || DRAWS_NOTHING.test(scriptUrl.pathname)) continue;

        scriptUrl.hash = '';
        if (!judgeAgainstRobots(snapshot, scriptUrl.href, TARGET_AGENT).allowed) blockedScripts.add(scriptUrl.href);
      } catch {
        // Invalid URL, skip
      }
    }

    if (blockedScripts.size > 0) {
      return warn(
        'js-blocked-resources',
        `${counted(blockedScripts.size, 'JavaScript resource')} may be blocked by robots.txt`,
        {
          blockedScripts: [...blockedScripts],
          totalScripts: scriptSources.length,
          impact: 'If one of these scripts writes content, search engines do not see that content',
          recommendation: 'Allow the scripts that write content in robots.txt; one that only counts visits can stay blocked',
        }
      );
    }

    return pass(
      'js-blocked-resources',
      'No JavaScript resources are blocked by robots.txt',
      {
        totalScripts: scriptSources.length,
        disallowPatterns: disallowCount,
      }
    );
  },
});
