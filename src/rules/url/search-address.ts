import type { AuditContext } from '../../types.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { isNoindex, readCanonical } from '../../pages/indexability.js';

const host = (url: string) => new URL(url).hostname.replace(/^www\./, '');

/** The address a search result shows, and what it is to the page */
export interface ShownAddress {
  address: string;
  /** How a message calls it: the page's own URL, its canonical, or where its URL redirects to */
  subject: 'URL' | 'Canonical URL' | 'Final URL';
}

/**
 * The address a search engine shows for a page: its canonical on the same
 * site, else the one that served the page. `?sort=date&order=DESC` of a list whose canonical is
 * `/books` is judged as `/books`; that it exists is no fault of the address.
 *
 * @returns undefined for a noindex page, which no search result shows
 */
export function shownAddress(context: AuditContext): ShownAddress | undefined {
  const { $, headers, url } = context;
  if (isNoindex({ $, headers })) return undefined;
  const finalUrl = finalUrlOf(context);
  try {
    const canonical = readCanonical({ $, headers, url, finalUrl, baseUrl: baseUrlOf(context) });
    if (canonical && host(canonical) === host(url)) return { address: canonical, subject: canonical === url ? 'URL' : 'Canonical URL' };
  } catch {
    // An address that does not parse names no other
  }
  return { address: finalUrl, subject: finalUrl === url ? 'URL' : 'Final URL' };
}

/** The same address without what it is */
export const searchAddress = (context: AuditContext): string | undefined => shownAddress(context)?.address;

export const NOT_SHOWN = 'The page is noindex, so no search result shows its address';
