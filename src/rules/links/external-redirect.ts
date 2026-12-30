import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { urlServiceFor } from '../../net/url-service.js';
import { SINGLE_PAGE_BUDGET_MS, checkExternalLinks, externalTarget } from '../../site/external-links.js';
import { finalUrlOf, stripUserinfo } from '../../crawler/url-filter.js';
import { endsAtErrorPage } from '../../net/error-destination.js';
import { agree, counted } from '../count.js';
import { isSignInUrl } from '../visitor-url.js';
import { addsLanguage } from '../language-redirect.js';

const ID = 'links-external-redirect';

/**
 * Hosts whose addresses are made to be shared and kept: the service gives them
 * out, and says that they stay. General shorteners (bit.ly) are left out: where
 * their owner points them does change.
 */
const SHARE_HOSTS = new Set(['youtu.be', 'wa.me', 'm.me', 'doi.org', 'dx.doi.org', 'hdl.handle.net', 'join.slack.com', 'discord.gg', 'maps.app.goo.gl']);

const isShareAddress = (url: string): boolean => SHARE_HOSTS.has(new URL(url).hostname.replace(/^www\./, ''));

/** Whether a URL's query holds another URL, spelled with or without percent-encoding */
function carries(url: string, other: string): boolean {
  const bare = (text: string) => text.replace(/^https?:\/\//, '').replace(/[#/]+$/, '');
  try {
    const wanted = bare(decodeURI(other));
    return wanted !== '' && [...new URL(url).searchParams.values()].some((value) => bare(value).includes(wanted));
  } catch {
    return false;
  }
}

/**
 * Whether where a link ended is an answer to this one visit, not the link's new
 * address: the sign-in form that leads back to the link (`?return_to=`), the
 * form of a share button, or the same URL with parameters added (`?gi=ab12`).
 */
function endsForThisVisit(from: string, to: string, pageUrl: string): boolean {
  if (isSignInUrl(to) && !isSignInUrl(from)) return true;
  // A share button carries the page's address without what a visit added (`?ref=menu`)
  const page = pageUrl.split(/[?#]/)[0];
  if (carries(from, page) && carries(to, page)) return true;
  const [asked, ended] = [new URL(from), new URL(to)];
  if (asked.origin !== ended.origin || asked.pathname !== ended.pathname || asked.searchParams.size >= ended.searchParams.size) return false;
  return [...asked.searchParams].every(([name, value]) => ended.searchParams.getAll(name).includes(value));
}
/** "See Other" (RFC 9110, 15.4.4): the answer is at another address, which does not take the place of this one */
const SEE_OTHER = 303;

const LISTED = 10;
/** What `links-external-valid` checks on a single page when no option says otherwise */
const DEFAULT_MAX_URLS = 2000;

/**
 * Rule: external links point at the address that answers
 *
 * A link to an address that now redirects still works, but every click takes
 * the extra hop, and a redirect is often the first sign that a page moved or
 * a domain changed hands. Google Search Central ("Redirects and Google
 * Search") describes redirects as a way to send visitors to a new URL; the
 * link itself can say the new URL. This reads the run's one check of each
 * external target (the one `links-external-valid` uses), so it asks nothing
 * new. The persisted link cache keeps the final URL with the status, so a
 * second audit reads the same answer as the first.
 *
 * A page passes only when every external link on it was answered. One that was
 * not may be the link that redirected last time, and a pass would read as
 * fixed.
 */
export const externalRedirectRule = defineRule({
  id: ID,
  name: 'External Links That Redirect',
  description: 'Lists external links whose address redirects to another URL, with the URL each one ends at',
  category: 'links',
  weight: 2,
  advisory: true,
  run: async (context: AuditContext) => {
    const check =
      context.externalLinks ??
      (await checkExternalLinks(urlServiceFor(context), [context], {
        maxUrls: DEFAULT_MAX_URLS,
        budgetMs: SINGLE_PAGE_BUDGET_MS,
      }));
    if (!check.enabled) {
      return notMeasured(ID, 'External link checking is turned off ([external_links] enabled = false)', undefined, 'disabled');
    }

    const targets = [
      ...new Set(
        context.links
          .filter((link) => !link.isInternal)
          .map((link) => externalTarget(link.href))
          .filter((target): target is string => target !== null)
      ),
    ];
    if (targets.length === 0) {
      return notMeasured(ID, 'No external links on this page', undefined, 'not-applicable');
    }

    const redirecting: Array<{ url: string; finalUrl: string; status: number }> = [];
    let checked = 0;
    let forThisVisit = 0;
    let shareAddresses = 0;
    let seeOther = 0;
    const toErrorPage: Array<{ url: string; finalUrl: string }> = [];
    const toLanguage: Array<{ url: string; finalUrl: string }> = [];
    let notChecked = 0;
    for (const target of targets) {
      const info = check.results.get(target);
      if (!info) notChecked++;
      else if (info.status > 0) {
        checked++;
        // Compared and listed without `user:password@`: a credential is
        // never repeated in a report, and a request that sent it as a header
        // ends on the same address without it
        const from = stripUserinfo(target);
        const to = stripUserinfo(info.finalUrl);
        if (to !== from && isShareAddress(from)) shareAddresses++;
        else if (endsAtErrorPage(from, to)) toErrorPage.push({ url: from, finalUrl: to });
        else if (to !== from && endsForThisVisit(from, to, finalUrlOf(context))) forThisVisit++;
        else if (to !== from && info.redirectStatus === SEE_OTHER) seeOther++;
        else if (to !== from && addsLanguage(from, to)) toLanguage.push({ url: from, finalUrl: to });
        else if (to !== from) redirecting.push({ url: from, finalUrl: to, status: info.status });
      } else notChecked++;
    }

    const details = {
      totalExternal: targets.length,
      checked,
      ...(notChecked > 0 && { noAnswer: notChecked }),
      ...(forThisVisit > 0 && { redirectedForThisVisit: forThisVisit }),
      ...(shareAddresses > 0 && { shareAddresses }),
      ...(seeOther > 0 && { answeredSeeOther: seeOther }),
      ...(toErrorPage.length > 0 && { redirectedToErrorPage: toErrorPage.length, errorPageRedirects: toErrorPage.slice(0, LISTED) }),
      ...(toLanguage.length > 0 && { redirectedToLanguage: toLanguage.length, languageRedirects: toLanguage.slice(0, LISTED) }),
    };

    if (redirecting.length > 0) {
      const first = redirecting[0];
      return warn(ID, `${counted(redirecting.length, 'external link')} ${agree(redirecting.length, 'redirects', 'redirect')}; first, ${first.url} goes to ${first.finalUrl}`, {
        ...details,
        redirectCount: redirecting.length,
        redirects: redirecting.slice(0, LISTED),
        recommendation: 'Point each link at the URL it ends at, after checking that page is still the one you meant.',
      });
    }
    if (checked === 0) {
      return notMeasured(ID, 'No external link was checked this run', details, 'could-not-verify');
    }
    if (notChecked + toErrorPage.length > 0) {
      const answered = checked - toErrorPage.length;
      const unknown = [
        ...(notChecked > 0 ? [`${notChecked} of ${targets.length} gave no answer or were not asked`] : []),
        ...(toErrorPage.length > 0
          ? [`${toErrorPage.length} of ${targets.length} led this check to an error page or a bot check (first, ${toErrorPage[0].url})`]
          : []),
      ].join(', and ');
      const message =
        answered > 0
          ? `${counted(answered, 'external link')} checked ${agree(answered, 'does', 'do')} not redirect, but ${unknown}`
          : `Where the external links lead is not known: ${unknown}`;
      return notMeasured(ID, message, details, 'could-not-verify');
    }
    if (forThisVisit + toLanguage.length + shareAddresses + seeOther > 0) {
      const led = [
        ...(forThisVisit > 0 ? [`${forThisVisit} led to a sign-in, a share form or the same URL with parameters added`] : []),
        ...(toLanguage.length > 0 ? [`${toLanguage.length} led to the same page in a language`] : []),
        ...(shareAddresses > 0 ? [`${counted(shareAddresses, 'is a permanent share address', 'are permanent share addresses')} (youtu.be, wa.me, doi.org and the like)`] : []),
        ...(seeOther > 0 ? [`${seeOther} answered 303, which sends a visitor on without replacing the address`] : []),
      ];
      return pass(ID, `None of the ${checked} external links checked moved to a new address; ${led.join(', ')}`, details);
    }
    return pass(ID, checked === 1 ? 'The 1 external link checked does not redirect' : `None of the ${checked} external links checked redirects`, details);
  },
});
