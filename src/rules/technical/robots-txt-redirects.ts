import type { AuditContext } from '../../types.js';
import { ENDLESS_REDIRECTS, MAX_ROBOTS_REDIRECTS, robotsErrorMessage } from '../../crawler/robots.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { counted } from '../count.js';

const ID = 'technical-robots-txt-redirects';

/**
 * Rule: redirects on the way to robots.txt (advisory)
 *
 * A crawler has to follow five redirects and may give up after them (RFC 9309
 * §2.3.1.2, https://www.rfc-editor.org/rfc/rfc9309.html). Google then takes the
 * file for a 404, so every URL is allowed
 * (https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt).
 *
 * Apart from `technical-robots-txt-exists`, which is scored: it passes a file
 * at the end of a long chain, since the audit read it, and takes no reading
 * from an endless one. Neither says that the rules may go unread.
 */
export const robotsTxtRedirectsRule = defineRule({
  id: ID,
  name: 'Robots.txt Within Five Redirects',
  description: 'Notes a robots.txt that redirects in a loop, or more than the five times a crawler has to follow',
  category: 'technical',
  weight: 1,
  advisory: true,
  run: (context: AuditContext) => {
    const robots = context.robotsTxt;
    if (!robots) return notMeasured(ID, 'This run did not read robots.txt itself', undefined, 'not-applicable');
    const { url, problem, redirects = 0 } = robots;
    const recommendation = 'Answer /robots.txt with the file itself and status 200, or redirect to it once';
    if (problem === ENDLESS_REDIRECTS) return warn(ID, robotsErrorMessage(robots), { url, endless: true, recommendation });
    if (robots.outcome === 'error') return notMeasured(ID, robotsErrorMessage(robots), { url }, 'could-not-verify');
    if (robots.outcome === 'ok' && redirects > MAX_ROBOTS_REDIRECTS) {
      return warn(
        ID,
        `${url} is reached after ${counted(redirects, 'redirect')}. A crawler may stop after ${MAX_ROBOTS_REDIRECTS} and crawl as if there were no robots.txt, so its rules may not be read`,
        { url, redirects, maxRedirects: MAX_ROBOTS_REDIRECTS, recommendation }
      );
    }
    if (robots.outcome === 'absent' && redirects > 0) {
      return pass(ID, `${url} redirects ${counted(redirects, 'time')} and ends at HTTP ${robots.status}: ${robots.status === 404 || robots.status === 410 ? 'there is no robots.txt' : 'no robots.txt is given'}, so no rules go unread`, { url, redirects });
    }
    return pass(ID, redirects === 0 ? 'robots.txt is not redirected' : `robots.txt is reached after ${counted(redirects, 'redirect')}`, { url, redirects });
  },
});
