import type { AuditContext } from '../../types.js';
import { defineRule, pass, notMeasured, fail } from '../define-rule.js';
import { urlServiceFor } from '../../net/url-service.js';
import { rethrowIfAborted } from '../../shared/errors.js';
import { internalLinkTargets } from './link-targets.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { PASSING_ERRORS } from '../../net/url-service.js';
import { observedFailure, observedFinalStatus, observedRedirectEnd } from '../../site/first-hops.js';
import { brokenReason } from '../../site/external-links.js';
import { isHiddenMailUrl, restoresHiddenMail } from '../../site/hidden-mail.js';
import { counted, every } from '../count.js';

/**
 * Why some links have no verdict: the site refused the check, or gave no answer.
 */
function unverifiedMessage(total: number, unchecked: number, hostRefused: boolean, refusedWith: readonly number[], looping: number): string {
  const noAnswer = hostRefused ? 'the site kept refusing requests' : 'no answer, or the host was limiting requests';
  const statuses = [...new Set(refusedWith)].sort((a, b) => a - b).join(', ');
  const start = 'No broken internal links found, but';
  const loops = `${looping === 1 ? 'redirects' : 'redirect'} in a loop, which links-redirect-chains reports`;
  if (unchecked + refusedWith.length === 0) return `${start} ${looping} of ${total} ${loops}`;
  const also = looping > 0 ? `; ${looping} more ${loops}` : '';
  if (refusedWith.length === 0) return `${start} ${unchecked} of ${total} could not be checked (${noAnswer})${also}`;
  const refused = `answered HTTP ${statuses}, which may be meant for this check only`;
  if (unchecked === 0) return `${start} ${refusedWith.length} of ${total} could not be verified (${refused})${also}`;
  return `${start} ${unchecked + refusedWith.length} of ${total} could not be verified (${refusedWith.length} ${refused}; ${unchecked}: ${noAnswer})${also}`;
}

/** Where a redirecting link ended, as the crawl saw it or the check did; undefined for one that does not leave its address */
function endOf(context: AuditContext, href: string, checked: string | undefined): string | undefined {
  const end = observedRedirectEnd(context.site, href)?.finalUrl ?? checked;
  return end === undefined || end === href ? undefined : end;
}

/**
 * Rule: Check that internal links return 200 (fail if 404/410/5xx)
 *
 * Another 4xx, such as 401 or 403, is the server refusing this client. It says
 * neither that a visitor gets the page nor that the link is broken. A host name
 * that does not resolve, or a refused connection, is broken, as for an external link.
 *
 * A 500, 502 or 504 is often gone a minute later, so a link that answered one
 * is asked once more. When the error stays, the link is right and the page
 * behind it fails: the message says so.
 */
export const brokenInternalRule = defineRule({
  id: 'links-broken-internal',
  name: 'No Broken Internal Links',
  description: 'Checks that all internal links return HTTP 200 status codes',
  category: 'links',
  // As much as a broken image: either way a visitor asks for something that is not there
  weight: 15,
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

    const targets = internalLinkTargets(links, finalUrlOf(context)).filter((href) => !(isHiddenMailUrl(href) && restoresHiddenMail(context.$)));

    const brokenLinks: Array<{ href: string; statusCode: number; finalUrl?: string; reason?: string }> = [];
    let recovered = 0;
    // Status 0 means the check got no answer (timeout or network error). That
    // says nothing about the page, and on developer.mozilla.org every such URL
    // answered 200 when asked again, so it is reported apart from broken.
    const uncheckedLinks: string[] = [];
    // Links that redirect in a loop did answer: links-redirect-chains fails them
    const loopingLinks: string[] = [];
    const refusedLinks: Array<{ href: string; statusCode: number }> = [];

    // Asked once per run whichever page links them, and in parallel within
    // the service's limits; results are read back in link order. A form the
    // crawl already fetched or checked is read from what it answered then.
    const urls = urlServiceFor(context);
    const answers = await Promise.all(
      targets.map(async (href) => {
        const observed = observedFinalStatus(context.site, href);
        if (observed === null) {
          const failure = observedFailure(context.site, href);
          return failure === undefined ? null : { status: 0, failure };
        }
        const passing = observed !== undefined && PASSING_ERRORS.has(observed);
        if (observed !== undefined && !passing) return { status: observed, rateLimited: false };
        try {
          // The crawl asked with GET, which a HEAD that succeeds would not contradict
          const info = await (passing ? urls.get(href, { method: 'GET' }) : urls.status(href));
          if (!passing) return info;
          if (info.status > 0 && info.status < 400) recovered++;
          return info.status === 0 || info.rateLimited ? { status: observed, rateLimited: false } : info;
        } catch (error) {
          rethrowIfAborted(error, context.signal);
          return passing ? { status: observed, rateLimited: false } : null;
        }
      })
    );
    targets.forEach((href, i) => {
      const info = answers[i];
      if (info?.status === 0 && (info.failure === 'dns' || info.failure === 'refused')) {
        brokenLinks.push({ href, statusCode: 0, reason: brokenReason(info) });
        return;
      }
      // A host still rate-limiting after the retries said nothing about the page
      if (!info || info.status === 0 || info.rateLimited) {
        (observedRedirectEnd(context.site, href)?.loop ? loopingLinks : uncheckedLinks).push(href);
      } else if (info.status === 404 || info.status === 410 || info.status >= 500) {
        const finalUrl = endOf(context, href, 'finalUrl' in info ? info.finalUrl : undefined);
        brokenLinks.push({ href, statusCode: info.status, ...(finalUrl && { finalUrl }) });
      } else if (info.status >= 400) {
        refusedLinks.push({ href, statusCode: info.status });
      }
    });

    const details = {
      totalChecked: targets.length,
      totalLinks: internalLinks.length,
      ...(recovered > 0 && { answeredOnSecondTry: recovered }),
      ...(uncheckedLinks.length > 0 && {
        uncheckedCount: uncheckedLinks.length,
        uncheckedLinks: uncheckedLinks.slice(0, 10),
      }),
      ...(loopingLinks.length > 0 && {
        loopCount: loopingLinks.length,
        loopingLinks: loopingLinks.slice(0, 10),
        note: 'links-redirect-chains reports the links that redirect in a loop',
      }),
      ...(refusedLinks.length > 0 && {
        refusedCount: refusedLinks.length,
        refusedLinks: refusedLinks.slice(0, 10),
      }),
    };

    if (brokenLinks.length > 0) {
      const failing = brokenLinks.filter(({ statusCode }) => statusCode >= 500);
      const errors = [...new Set(failing.map(({ statusCode }) => statusCode))].sort((a, b) => a - b).join(', ');
      return fail(
        'links-broken-internal',
        failing.length === brokenLinks.length
          ? `${counted(failing.length, 'internal link leads', 'internal links lead')} to a server error (HTTP ${errors}) out of ${targets.length}`
          : `Found ${counted(brokenLinks.length, 'broken internal link')} out of ${targets.length}${failing.length > 0 ? `, ${failing.length} of them to a server error (HTTP ${errors})` : ''}`,
        {
          ...details,
          ...(failing.length > 0 && {
            serverErrorCount: failing.length,
            recommendation: 'A server error is the fault of the page, not of the link: open the address, and repair the page where the error stays.',
          }),
          brokenCount: brokenLinks.length,
          // All of them: this is the list a reader works through, and a count beside a part of it sent them looking
          brokenLinks,
        }
      );
    }

    if (uncheckedLinks.length > 0 || refusedLinks.length > 0 || loopingLinks.length > 0) {
      // Our request failed, not the page's link: nothing to fix, and no pass either
      const hostRefused = answers.some((info) => info && 'failure' in info && info.failure === 'host-refused');
      return notMeasured(
        'links-broken-internal',
        unverifiedMessage(targets.length, uncheckedLinks.length, hostRefused, refusedLinks.map(({ statusCode }) => statusCode), loopingLinks.length),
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
