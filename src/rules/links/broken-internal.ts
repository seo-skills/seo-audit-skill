import type { AuditContext } from '../../types.js';
import { defineRule, pass, notMeasured, fail } from '../define-rule.js';
import { urlServiceFor } from '../../net/url-service.js';
import { rethrowIfAborted } from '../../shared/errors.js';
import { internalLinkTargets } from './link-targets.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { observedFinalStatus } from '../../site/first-hops.js';
import { counted, every } from '../count.js';

/**
 * Cloudflare writes each mail address of a page as a link to this address, and
 * the script it adds to the page turns it back into `mailto:`. A copy of such a
 * page without the script keeps a link that leads nowhere.
 */
function isHiddenMail(href: string, $: AuditContext['$']): boolean {
  return /^https?:\/\/[^/]+\/cdn-cgi\/l\/email-protection$/.test(href) && $('script[src*="/email-decode"]').length > 0;
}

/**
 * Rule: Check that internal links return 200 (fail if 404/410/5xx)
 */
export const brokenInternalRule = defineRule({
  id: 'links-broken-internal',
  name: 'No Broken Internal Links',
  description: 'Checks that all internal links return HTTP 200 status codes',
  category: 'links',
  weight: 1,
  run: async (context: AuditContext) => {
    const { links } = context;
    const internalLinks = links.filter((link) => link.isInternal);

    if (internalLinks.length === 0) {
      return pass(
        'links-broken-internal',
        'No internal links found to check',
        { totalLinks: 0 }
      );
    }

    const targets = internalLinkTargets(links, finalUrlOf(context)).filter((href) => !isHiddenMail(href, context.$));

    const brokenLinks: Array<{ href: string; statusCode: number }> = [];
    // Status 0 means the check got no answer (timeout or network error). That
    // says nothing about the page, and on developer.mozilla.org every such URL
    // answered 200 when asked again, so it is reported apart from broken.
    const uncheckedLinks: string[] = [];

    // Asked once per run whichever page links them, and in parallel within
    // the service's limits; results are read back in link order. A form the
    // crawl already fetched or checked is read from what it answered then.
    const urls = urlServiceFor(context);
    const answers = await Promise.all(
      targets.map(async (href) => {
        const observed = observedFinalStatus(context.site, href);
        if (observed !== undefined) return observed === null ? null : { status: observed, rateLimited: false };
        try {
          return await urls.status(href);
        } catch (error) {
          rethrowIfAborted(error, context.signal);
          return null;
        }
      })
    );
    targets.forEach((href, i) => {
      const info = answers[i];
      // A host still rate-limiting after the retries said nothing about the page
      if (!info || info.status === 0 || info.rateLimited) {
        uncheckedLinks.push(href);
      } else if (info.status === 404 || info.status === 410 || info.status >= 500) {
        brokenLinks.push({ href, statusCode: info.status });
      }
    });

    const details = {
      totalChecked: targets.length,
      totalLinks: internalLinks.length,
      ...(uncheckedLinks.length > 0 && {
        uncheckedCount: uncheckedLinks.length,
        uncheckedLinks: uncheckedLinks.slice(0, 10),
      }),
    };

    if (brokenLinks.length > 0) {
      return fail(
        'links-broken-internal',
        `Found ${counted(brokenLinks.length, 'broken internal link')} out of ${targets.length}`,
        {
          ...details,
          brokenCount: brokenLinks.length,
          brokenLinks: brokenLinks.slice(0, 10), // Limit to first 10
        }
      );
    }

    if (uncheckedLinks.length > 0) {
      // Our request failed, not the page's link: nothing to fix, and no pass either
      const refused = answers.some((info) => info && 'failure' in info && info.failure === 'host-refused');
      return notMeasured(
        'links-broken-internal',
        `No broken internal links found, but ${uncheckedLinks.length} of ${targets.length} could not be checked (${refused ? 'the site kept refusing requests' : 'no answer, or the host was limiting requests'})`,
        details,
        'could-not-verify'
      );
    }

    return pass(
      'links-broken-internal',
      `${every(targets.length, 'internal link')} ${targets.length === 1 ? 'is' : 'are'} accessible`,
      details
    );
  },
});
