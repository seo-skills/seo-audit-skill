import { observationFor, observedRedirectEnd } from '../../site/first-hops.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { redirectChain, urlServiceFor } from '../../net/url-service.js';
import { advisedAddress } from '../../shared/advised-address.js';
import { rethrowIfAborted } from '../../shared/errors.js';
import { LINKS_FOLLOWED, endsBroken, internalLinkTargets } from './link-targets.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { registrableDomain } from '../../crawler/scope.js';
import { counted, every } from '../count.js';
import { AT_SECTION_ADVICE, endsAtHome, endsAtSection, movedToOwnHost } from './lost-page.js';
import { isActionUrl, isSignInUrl, isVisitorUrl } from '../visitor-url.js';
import { addsLanguage } from '../language-redirect.js';

const UPDATE = 'Update links to point directly to final destination URLs';

const domainOf = (url: string): string => {
  const { hostname } = new URL(url);
  return registrableDomain(hostname) ?? hostname;
};

/** Whether an address of the site leads to another owner's, as a short one for an invitation or a repository does */
const leavesTheSite = (link: { url: string; finalUrl: string }): boolean =>
  domainOf(link.url) !== domainOf(link.finalUrl) && !movedToOwnHost(link.url, link.finalUrl) && !endsAtHome(link);

/**
 * What to do about the links. Apart are those that may have lost their page, an
 * inner address sent to the home page or to the section above it, and those
 * that leave the site: the place they lead to changes, and is changed in one place.
 */
function recommend(all: ReadonlyArray<{ url: string; finalUrl: string }>): string {
  const own = all.filter((link) => !leavesTheSite(link));
  const out = all.find(leavesTheSite);
  const kept = out && `An address of yours that leads to another site (${advisedAddress(out.url)}) is best linked as it is where it stands for something that changes, such as an invitation: one change to the redirect then mends every link. Only make sure that it still leads there, in one step`;
  return [...(own.length > 0 ? [adviceOn(own)] : []), ...(kept ? [kept] : [])].join('. ');
}

function adviceOn(links: ReadonlyArray<{ url: string; finalUrl: string }>): string {
  const advice = adviceFor(links);
  return links.some(endsAtSection) ? `${advice}. ${AT_SECTION_ADVICE}` : advice;
}

function adviceFor(links: ReadonlyArray<{ url: string; finalUrl: string }>): string {
  const lost = links.filter(endsAtHome).length;
  if (lost === 0) return UPDATE;
  const find = 'find the page the link means, or remove the link: an address that redirects to the home page has often lost its page or is mistyped';
  return lost === links.length ? find[0].toUpperCase() + find.slice(1) : `${UPDATE}. Where that is the home page, ${find}`;
}

const withoutHash = (url: string): string => {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    return parsed.href;
  } catch {
    return url;
  }
};

/**
 * Whether where a link ended is an answer to this visit: the sign-in form in
 * front of an account page, a temporary redirect from the site's own sign-in to
 * another host's ("Sign in with ..."), whose address holds a one-time token, one
 * from or to a page of the visitor's own (the empty basket in front of a checkout), or
 * one to the visitor's language. The link names the right address, and a direct
 * one would be wrong. A permanent redirect says that the address moved, for
 * everyone.
 */
async function endsForThisVisit(context: AuditContext, from: string, to: string): Promise<boolean> {
  if (isSignInUrl(to) && !isSignInUrl(from)) return true;
  if (isActionUrl(from)) return true;
  if (!addsLanguage(from, to) && !isVisitorUrl(from) && !(isSignInUrl(to) && new URL(from).host !== new URL(to).host) && !(isVisitorUrl(to) && !isSignInUrl(to))) return false;
  const first = observationFor(context.site, from) ?? (await urlServiceFor(context).firstHop(from));
  return first.status === 302 || first.status === 303 || first.status === 307;
}

/**
 * Rule: Check for redirect chains in internal links
 *
 * Links that go through multiple redirects waste crawl budget, slow down
 * user navigation, and dilute PageRank. Direct links are preferred.
 *
 * Every link is judged: from the answer the crawl recorded for that exact URL,
 * or from the status check that links-broken-internal makes of it. A page does
 * not pass while one of its links gave no answer.
 */
export const redirectChainsRule = defineRule({
  id: 'links-redirect-chains',
  name: 'No Redirect Chains',
  description: 'Checks that internal links do not go through multiple redirects',
  category: 'links',
  weight: 1,
  run: async (context: AuditContext) => {
    const { links } = context;

    // Distinct other pages: a sample spent on fragments of this page, or on
    // the page itself, checks nothing (3 of 20 on developer.mozilla.org)
    const uniqueUrls = internalLinkTargets(links, finalUrlOf(context));

    if (uniqueUrls.length === 0) {
      return pass(
        'links-redirect-chains',
        'No internal links to check',
        { totalChecked: 0 }
      );
    }

    // The crawl recorded what each linked URL answered. Of the links it did not
    // ask, the first LINKS_FOLLOWED are followed hop by hop
    const asked = new Set(uniqueUrls.slice(0, LINKS_FOLLOWED));
    let sampleSize = 0;
    /** Links that got no answer, or a refusal: whether they redirect is not known */
    let unanswered = 0;

    const found: Array<{
      url: string;
      finalUrl: string;
      redirectCount: number;
      chain: string[];
    }> = [];
    // Links whose redirects come back to a URL already visited: they never
    // reach a page, for a visitor or a crawler
    const loopingLinks: Array<{ url: string; chain: string[] }> = [];

    for (const url of uniqueUrls) {
      const observed = observedRedirectEnd(context.site, url);
      if (observed === null) {
        unanswered++;
        continue;
      }
      if (observed === undefined && !asked.has(url)) {
        // links-broken-internal asks for every link's status once per run; where
        // that request ended says whether the link redirects, but not how often
        try {
          const info = await urlServiceFor(context).status(url);
          if (info.status === 0 || info.rateLimited) {
            unanswered++;
            continue;
          }
          sampleSize++;
          if (endsBroken(info.status)) continue;
          if (withoutHash(info.finalUrl) !== withoutHash(url)) {
            found.push({ url, finalUrl: info.finalUrl, redirectCount: 1, chain: [url, info.finalUrl] });
          }
        } catch (error) {
          rethrowIfAborted(error, context.signal);
        }
        continue;
      }
      sampleSize++;
      if (observed) {
        if (observed.loop) loopingLinks.push({ url, chain: [url] });
        else if (observed.hops > 0 && !endsBroken(observed.status)) {
          found.push({ url, finalUrl: observed.finalUrl, redirectCount: observed.hops, chain: [url, observed.finalUrl] });
        }
        continue;
      }
      try {
        const result = await redirectChain(context, url, 5);

        if (result.loop) {
          loopingLinks.push({ url, chain: result.chain });
        } else if (result.statusCode === 0 && result.redirectCount === 0) {
          sampleSize--;
          unanswered++;
        } else if (result.redirectCount > 0 && !endsBroken(result.statusCode)) {
          found.push({
            url,
            finalUrl: result.finalUrl,
            redirectCount: result.redirectCount,
            chain: result.chain,
          });
        }
      } catch (error) {
        rethrowIfAborted(error, context.signal);
        sampleSize--;
        unanswered++;
      }
    }

    const redirectingLinks: typeof found = [];
    for (const link of found) if (!(await endsForThisVisit(context, link.url, link.finalUrl))) redirectingLinks.push(link);
    const forThisVisit = found.length - redirectingLinks.length;
    const visit = { ...(forThisVisit > 0 && { redirectedForThisVisit: forThisVisit }), ...(unanswered > 0 && { unansweredCount: unanswered }) };
    const unread = unanswered > 0 ? `; ${unanswered} more could not be checked` : '';

    if (loopingLinks.length > 0) {
      return fail(
        'links-redirect-chains',
        `Found ${counted(loopingLinks.length, 'link')} into a redirect loop${unread}`,
        {
          totalChecked: sampleSize,
          totalInternalLinks: uniqueUrls.length,
          loopCount: loopingLinks.length,
          ...visit,
          loops: loopingLinks.slice(0, 5),
          longChainCount: redirectingLinks.filter((l) => l.redirectCount >= 3).length,
          shortChainCount: redirectingLinks.filter((l) => l.redirectCount < 3).length,
          recommendation: 'Fix the redirect so it ends on a page, or point the links at the page they should reach',
        }
      );
    }

    if (redirectingLinks.length === 0 && unanswered > 0) {
      return notMeasured(
        'links-redirect-chains',
        `${unanswered} of ${counted(uniqueUrls.length, 'internal link')} could not be checked${sampleSize > 0 ? `; no other goes to an address that moved` : ''}`,
        { ...visit, totalChecked: sampleSize, totalInternalLinks: uniqueUrls.length },
        'could-not-verify'
      );
    }

    if (redirectingLinks.length === 0) {
      return pass(
        'links-redirect-chains',
        forThisVisit > 0
          ? `No internal link of the ${sampleSize} checked goes to an address that moved; ${forThisVisit} led to a sign-in, a share form, a page of the visitor's own or the visitor's language`
          : `${every(sampleSize, 'internal link')} checked ${sampleSize === 1 ? 'resolves' : 'resolve'} directly`,
        {
          ...visit,
          totalChecked: sampleSize,
          totalInternalLinks: uniqueUrls.length,
        }
      );
    }

    // Separate by severity
    const longChains = redirectingLinks.filter((l) => l.redirectCount >= 3);
    const shortChains = redirectingLinks.filter((l) => l.redirectCount < 3);

    // Fail if any chains have 3+ redirects
    if (longChains.length > 0) {
      return fail(
        'links-redirect-chains',
        `Found ${counted(longChains.length, 'link')} with 3+ redirect hops${unread}`,
        {
          totalChecked: sampleSize,
          totalInternalLinks: uniqueUrls.length,
          longChainCount: longChains.length,
          shortChainCount: shortChains.length,
          ...visit,
          longChains: longChains.slice(0, 5).map((l) => ({
            url: l.url,
            finalUrl: l.finalUrl,
            redirectCount: l.redirectCount,
            chain: l.chain,
          })),
          recommendation: recommend(redirectingLinks),
        }
      );
    }

    // Warn for 1-2 redirect hops
    return warn(
      'links-redirect-chains',
      `Found ${counted(shortChains.length, 'link')} with 1-2 redirect hops${unread}`,
      {
        totalChecked: sampleSize,
        totalInternalLinks: uniqueUrls.length,
        redirectingLinkCount: shortChains.length,
        ...visit,
        redirectingLinks: shortChains.slice(0, 10).map((l) => ({
          url: l.url,
          finalUrl: l.finalUrl,
          redirectCount: l.redirectCount,
        })),
        recommendation: recommend(shortChains),
      }
    );
  },
});
