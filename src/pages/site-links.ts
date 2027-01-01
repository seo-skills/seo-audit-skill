/** Whose site a link leads to: the audited one's, or another's. */
import type { AuditContext } from '../types.js';
import { registrableDomain } from '../crawler/scope.js';
import { baseUrlOf, finalUrlOf } from '../crawler/url-filter.js';

const withoutWww = (host: string): string => host.replace(/^www\./, '');

/** Whether a link leads to the audited site, written as a path or in full; null when it leads to no page */
export function leadsToOwnSite(context: AuditContext, href: string): boolean | null {
  try {
    const target = new URL(href, baseUrlOf(context));
    if (!/^https?:$/.test(target.protocol)) return null;
    return withoutWww(target.host) === withoutWww(new URL(finalUrlOf(context)).host) || context.isInternalHost?.(target.host) === true;
  } catch {
    return null;
  }
}

/**
 * Whether a link leads to a site that is not the audited one's. A host under
 * the same registered name (`support.example.com` from `www.example.com`) is
 * the owner's too, whether or not the crawl covers it.
 */
export function leadsToAnotherSite(context: AuditContext, href: string): boolean {
  if (leadsToOwnSite(context, href) !== false) return false;
  const domain = registrableDomain(new URL(href, baseUrlOf(context)).hostname);
  return domain === null || domain !== registrableDomain(new URL(finalUrlOf(context)).hostname);
}

/**
 * Whether the page has a link of its own: to this site, to a place on the page,
 * or to an address to write to or call. "Download a browser" in an empty shell
 * leads to another site and says nothing of this one.
 */
export function hasOwnLink(context: AuditContext): boolean {
  return context.$('a[href]').toArray().some((el) => !leadsToAnotherSite(context, context.$(el).attr('href') ?? ''));
}
