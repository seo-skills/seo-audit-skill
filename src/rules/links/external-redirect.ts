import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { urlServiceFor } from '../../net/url-service.js';
import { SINGLE_PAGE_BUDGET_MS, checkExternalLinks, externalTarget } from '../../site/external-links.js';

const ID = 'links-external-redirect';
const LISTED = 10;
/** What `links-external-valid` checks on a single page when no option says otherwise */
const DEFAULT_MAX_URLS = 2000;

/** A URL without any `user:password@`, so a credential in a link is never repeated in a report */
function withoutCredentials(url: string): string {
  try {
    const parsed = new URL(url);
    if (!parsed.username && !parsed.password) return url;
    parsed.username = '';
    parsed.password = '';
    return parsed.href;
  } catch {
    return url;
  }
}

/**
 * Rule: external links point at the address that answers
 *
 * A link to an address that now redirects still works, but every click takes
 * the extra hop, and a redirect is often the first sign that a page moved or
 * a domain changed hands. Google Search Central ("Redirects and Google
 * Search") describes redirects as a way to send visitors to a new URL; the
 * link itself can say the new URL. This reads the run's one check of each
 * external target (the one `links-external-valid` uses), so it asks nothing
 * new. An answer from the persisted link cache holds a status but no final
 * URL, so a target answered from the cache is listed as not checked this run
 * (`seomator audit --refresh` asks again).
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
    const fromCache: string[] = [];
    let checked = 0;
    let notChecked = 0;
    for (const target of targets) {
      const info = check.results.get(target);
      if (!info) notChecked++;
      else if (info.cached) fromCache.push(withoutCredentials(target));
      else if (info.status > 0) {
        checked++;
        if (info.finalUrl !== target) {
          redirecting.push({ url: withoutCredentials(target), finalUrl: withoutCredentials(info.finalUrl), status: info.status });
        }
      } else notChecked++;
    }

    const details = {
      totalExternal: targets.length,
      checked,
      ...(fromCache.length > 0 && { notCheckedThisRun: fromCache.length, notCheckedThisRunUrls: fromCache.slice(0, LISTED) }),
      ...(notChecked > 0 && { noAnswer: notChecked }),
    };
    const aside = fromCache.length > 0 ? ` (${fromCache.length} answered from the link cache, not checked this run)` : '';

    if (redirecting.length > 0) {
      const first = redirecting[0];
      return warn(ID, `${redirecting.length} external link(s) redirect; first, ${first.url} goes to ${first.finalUrl}${aside}`, {
        ...details,
        redirectCount: redirecting.length,
        redirects: redirecting.slice(0, LISTED),
        recommendation: 'Point each link at the URL it ends at, after checking that page is still the one you meant.',
      });
    }
    if (checked === 0) {
      return notMeasured(ID, `No external link was checked this run${aside}`, details, 'could-not-verify');
    }
    return pass(ID, `None of the ${checked} external link(s) checked this run redirects${aside}`, details);
  },
});
