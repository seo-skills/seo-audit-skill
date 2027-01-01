/**
 * External link checking for a whole run.
 *
 * Every unique external target across the run's pages is checked once, most
 * linked first, within a budget. `links-external-valid` then reads each page's
 * verdicts from the result instead of fetching, and the run's report lists
 * broken targets with the pages that link to them.
 */
import type { ExternalLinkCheck, ExternalLinksExtras, LinkInfo, UrlInfo, UrlRequester } from '../types.js';
import { registrableDomain } from '../crawler/scope.js';
import { endsAsGone, endsAtErrorPage } from '../net/error-destination.js';
import { PASSING_ERRORS, RequestAbandonedError } from '../net/url-service.js';

export type { ExternalLinksExtras } from '../types.js';

export interface ExternalLinkBudget {
  maxUrls: number;
  budgetMs: number;
}

/** A single-page audit gives the rule this long */
export const SINGLE_PAGE_BUDGET_MS = 30_000;

/** Listed in `extras.externalLinks`; the counts always cover everything */
const MAX_LISTED_TARGETS = 500;
const MAX_LISTED_PAGES = 20;

export const EXTERNAL_LINKS_DISABLED: ExternalLinkCheck = {
  enabled: false,
  results: new Map(),
  notChecked: new Set(),
  linkedFrom: new Map(),
};

/** The URL to request for an external link, or null for one that is not http(s) */
export function externalTarget(href: string): string | null {
  try {
    const url = new URL(href);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

/** The domain a URL's host belongs to, or the host itself where there is none (an IP address, `localhost`) */
function domainOf(url: string): string {
  const { hostname } = new URL(url);
  return registrableDomain(hostname) ?? hostname;
}

/**
 * Check every external link on `pages`, each target once.
 *
 * Other hosts of the audited domain go first, then the targets linked from the
 * most pages, and of equals one from each page in turn: a budget that runs out
 * leaves the least-linked ones unchecked, and one long directory of links does
 * not use it up. A target the budget did not reach
 * is listed as not checked; it never makes a page pass or warn. One that
 * answered 500, 502 or 504, or did not answer in time, is asked once more after the others. A server error
 * that is left is "could not verify" on another owner's site: walls against
 * bots answer that too, and visitors may well get the page. On a host of the
 * audited domain it is the site's own failure, and stays broken. A target that
 * redirects to an error page answering 200 could not be verified either; one
 * whose last address says the page is gone is broken.
 */
export async function checkExternalLinks(
  service: UrlRequester,
  pages: Array<{ url: string; links: LinkInfo[] }>,
  budget: ExternalLinkBudget,
  onStart?: (targets: number, checked: () => number) => void
): Promise<ExternalLinkCheck> {
  const linkedFrom = new Map<string, string[]>();
  for (const page of pages) {
    for (const link of page.links) {
      if (link.isInternal) continue;
      const target = externalTarget(link.href);
      if (!target) continue;
      const from = linkedFrom.get(target);
      if (!from) linkedFrom.set(target, [page.url]);
      // Pages arrive once each, so a repeat can only be the page just added
      else if (from[from.length - 1] !== page.url) from.push(page.url);
    }
  }

  const own = new Set(pages.map((page) => domainOf(page.url)));
  /** Each target's place among those first linked from the same page */
  const place = new Map<string, number>();
  const seenOn = new Map<string, number>();
  for (const target of [...linkedFrom.keys()].sort((a, b) => a.localeCompare(b))) {
    if (own.has(domainOf(target))) continue;
    const page = linkedFrom.get(target)![0]!;
    place.set(target, seenOn.get(page) ?? 0);
    seenOn.set(page, place.get(target)! + 1);
  }
  const isOwn = new Map([...linkedFrom.keys()].map((target) => [target, own.has(domainOf(target))]));
  const targets = [...linkedFrom.keys()].sort(
    (a, b) =>
      Number(isOwn.get(b)) - Number(isOwn.get(a)) ||
      linkedFrom.get(b)!.length - linkedFrom.get(a)!.length ||
      (place.get(a) ?? 0) - (place.get(b) ?? 0) ||
      a.localeCompare(b)
  );
  const toCheck = targets.slice(0, budget.maxUrls);
  const notChecked = new Set(targets.slice(budget.maxUrls));
  const outOfTime = new Set<string>();
  const results = new Map<string, UrlInfo>();
  if (toCheck.length > 0) onStart?.(toCheck.length, () => results.size);

  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), budget.budgetMs);
  try {
    await Promise.all(
      toCheck.map(async (target) => {
        try {
          results.set(target, await service.status(target, stop.signal));
        } catch (error) {
          if (!(error instanceof RequestAbandonedError)) throw error;
          notChecked.add(target);
          outOfTime.add(target);
        }
      })
    );
    const failing = [...results].filter(([, info]) => PASSING_ERRORS.has(info.status) || info.failure === 'timeout').map(([target]) => target);
    await Promise.all(
      failing.map(async (target) => {
        try {
          results.set(target, await service.statusAgain(target, stop.signal));
        } catch (error) {
          // Out of time: its first answer stands
          if (!(error instanceof RequestAbandonedError)) throw error;
        }
      })
    );
  } finally {
    clearTimeout(timer);
  }
  for (const [target, info] of results) {
    if (info.verdict === 'broken' && info.status >= 500 && !own.has(domainOf(target))) results.set(target, { ...info, verdict: 'blocked' });
    // Answered 200, by a page that is not the one asked for
    else if (info.verdict === 'ok' && endsAtErrorPage(target, info.finalUrl)) results.set(target, { ...info, verdict: endsAsGone(target, info.finalUrl) ? 'broken' : 'blocked' });
  }
  return { enabled: true, results, notChecked, outOfTime, linkedFrom };
}

/** Why a target could not be verified, in words a report can show */
export function unverifiedReason(info: Pick<UrlInfo, 'status' | 'failure' | 'rateLimited'>): string {
  // A 503 says the server is unavailable, not that it counted requests
  if (info.status === 503) return 'unavailable (HTTP 503)';
  if (info.rateLimited) return `rate-limited (HTTP ${info.status})`;
  if (info.status >= 500 && info.status <= 599) return `server error (HTTP ${info.status})`;
  if (info.status >= 200 && info.status < 300) return 'led to an error page or a bot check';
  if (info.status) return `refused (HTTP ${info.status})`;
  if (info.failure === 'timeout') return 'timed out';
  if (info.failure === 'redirect-loop') return 'redirects without end';
  if (info.failure === 'private-address') return 'private address';
  if (info.failure === 'replay-miss') return 'not recorded (replay-miss)';
  if (info.failure === 'time-limit') return 'not asked: the time limit came first';
  if (info.failure === 'host-refused') return 'not asked: its host kept refusing requests';
  if (info.failure === 'host-silent') return 'not asked: its host stopped answering';
  return 'no response';
}

/** Why a target of an external link was left out, in words a report can show */
export function notCheckedReason(check: ExternalLinkCheck, target: string): string {
  if (!check.enabled) return 'not asked: external link checks are turned off';
  if (check.outOfTime?.has(target)) return 'not asked: the time limit of the external link checks came first (max_seconds)';
  if (check.notChecked.has(target)) return 'not asked: more external links than one run checks (max_urls)';
  return 'not asked in this run';
}

/** What a broken target answered */
export function brokenReason(info: Pick<UrlInfo, 'status' | 'failure' | 'missingHost'>): string {
  if (info.status >= 200 && info.status < 300) return 'redirects to a page that says it was not found';
  if (info.status) return info.status >= 500 ? `HTTP ${info.status} (server error)` : `HTTP ${info.status}`;
  if (info.failure === 'dns') return info.missingHost ? `redirects to ${info.missingHost}, whose domain does not resolve` : 'domain does not resolve';
  if (info.failure === 'refused') return 'connection refused';
  return 'no response';
}

/** The run-level list a report shows: broken targets and who links to them */
export function externalLinksExtras(check: ExternalLinkCheck): ExternalLinksExtras | undefined {
  if (!check.enabled || check.linkedFrom.size === 0) return undefined;
  const broken: ExternalLinksExtras['brokenTargets'] = [];
  const unverified: ExternalLinksExtras['unverifiedTargets'] = [];
  let fromCache = 0;
  for (const [url, info] of check.results) {
    if (info.cached) fromCache++;
    const pages = check.linkedFrom.get(url) ?? [];
    if (info.verdict === 'broken') {
      broken.push({ url, status: info.status, reason: brokenReason(info), linkedFrom: pages.slice(0, MAX_LISTED_PAGES), linkedFromCount: pages.length });
    } else if (info.verdict !== 'ok') {
      unverified.push({ url, status: info.status, reason: unverifiedReason(info), linkedFromCount: pages.length });
    }
  }
  const byReach = (a: { linkedFromCount: number; url: string }, b: { linkedFromCount: number; url: string }) =>
    b.linkedFromCount - a.linkedFromCount || a.url.localeCompare(b.url);
  broken.sort(byReach);
  unverified.sort(byReach);
  return {
    checked: check.results.size,
    broken: broken.length,
    couldNotVerify: unverified.length,
    notChecked: check.notChecked.size,
    ...(check.outOfTime && check.outOfTime.size > 0 && { outOfTime: check.outOfTime.size }),
    fromCache,
    brokenTargets: broken.slice(0, MAX_LISTED_TARGETS),
    unverifiedTargets: unverified.slice(0, MAX_LISTED_TARGETS),
  };
}
