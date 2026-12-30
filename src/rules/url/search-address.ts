import type { AuditContext } from '../../types.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { isNoindex, readCanonical } from '../../pages/indexability.js';

const host = (url: string) => new URL(url).hostname.replace(/^www\./, '');

/**
 * The address a search engine shows for a page: its canonical on the same
 * site, else its own. `?sort=date&order=DESC` of a list whose canonical is
 * `/books` is judged as `/books`; that it exists is no fault of the address.
 *
 * @returns undefined for a noindex page, which no search result shows
 */
export function searchAddress(context: AuditContext): string | undefined {
  const { $, headers, url } = context;
  if (isNoindex({ $, headers })) return undefined;
  try {
    const canonical = readCanonical({ $, headers, url, finalUrl: finalUrlOf(context), baseUrl: baseUrlOf(context) });
    return canonical && host(canonical) === host(url) ? canonical : url;
  } catch {
    return url;
  }
}

export const NOT_SHOWN = 'The page is noindex, so no search result shows its address';
