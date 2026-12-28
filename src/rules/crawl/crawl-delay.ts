import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { counted } from '../count.js';
import { RobotsMatcher } from '../../crawler/robots.js';

/**
 * Threshold in seconds above which crawl-delay is considered excessive
 */
const EXCESSIVE_DELAY_THRESHOLD = 10;

/**
 * The longest Crawl-delay a search engine is given, each read from the group it
 * obeys: its own, or else `*`. `*` comes first, so that a delay it sets is
 * named after it and not after an engine that only falls back to it.
 */
function longestCrawlDelay(content: string): { delay: number | null; userAgent: string | null } {
  let longest: { delay: number | null; userAgent: string | null } = { delay: null, userAgent: null };
  for (const userAgent of ['*', 'Googlebot', 'Bingbot']) {
    const delay = new RobotsMatcher(content, userAgent).crawlDelaySeconds;
    if (delay !== undefined && delay > (longest.delay ?? -1)) longest = { delay, userAgent };
  }
  return longest;
}

/**
 * Rule: Crawl Delay
 *
 * Checks for a Crawl-delay directive in robots.txt. While Google ignores
 * this directive, Bing and other engines honor it. Excessive crawl-delay
 * values can significantly slow down how quickly search engines discover
 * and index new content.
 */
export const crawlDelayRule = defineRule({
  id: 'crawl-crawl-delay',
  name: 'Crawl Delay',
  description: 'Checks for Crawl-delay directive in robots.txt',
  category: 'crawl',
  weight: 5,
  run: async (context: AuditContext) => {
    const robotsTxtContent = context.robotsTxtContent;

    if (!robotsTxtContent) {
      return pass(
        'crawl-crawl-delay',
        'No robots.txt content available to check',
        { robotsTxtAvailable: false }
      );
    }

    const { delay, userAgent } = longestCrawlDelay(robotsTxtContent);

    if (delay === null) {
      return pass(
        'crawl-crawl-delay',
        'No Crawl-delay directive found in robots.txt',
        { hasCrawlDelay: false }
      );
    }

    const details = {
      crawlDelay: delay,
      userAgent,
      thresholdSeconds: EXCESSIVE_DELAY_THRESHOLD,
    };

    if (delay > EXCESSIVE_DELAY_THRESHOLD) {
      return warn(
        'crawl-crawl-delay',
        `Crawl-delay is ${delay} seconds (excessive for user-agent: ${userAgent})`,
        {
          ...details,
          impact: 'High crawl-delay slows down content discovery and indexing by search engines',
          recommendation: `Reduce Crawl-delay to 1-${EXCESSIVE_DELAY_THRESHOLD} seconds or remove it; Google ignores this directive`,
        }
      );
    }

    return pass(
      'crawl-crawl-delay',
      `Crawl-delay is ${counted(delay, 'second')} for user-agent: ${userAgent} (reasonable)`,
      details
    );
  },
});
