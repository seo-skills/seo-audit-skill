import type { AuditContext } from '../../types.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { readPagination } from '../../pages/indexability.js';
import { canonicalElsewhere } from '../../site/groups.js';
import { parseRefresh } from '../redirect/refresh.js';
import { isHomepageUrl } from '../content/page-kind.js';

/** `/gb/en/`: the front page of one country in one language, as `isHomepageUrl` knows `/en-gb/` */
const COUNTRY_AND_LANGUAGE = /^\/([a-z]{2})\/([a-z]{2})\/?$/i;

/** `/en/ai/` has the shape, and is a page: "en" is no country */
function isCountryFront(path: string): boolean {
  const [, country, language] = COUNTRY_AND_LANGUAGE.exec(path) ?? [];
  if (!country) return false;
  const known = (type: 'region' | 'language', code: string) => new Intl.DisplayNames(['en'], { type, fallback: 'none' }).of(code) !== undefined;
  return known('region', country.toUpperCase()) && known('language', language.toLowerCase());
}

/** Whether a URL is the site's front page, or that of one country or language, `/index.html` included */
function isFrontPage(url: string): boolean {
  try {
    const at = new URL(url);
    at.pathname = at.pathname.replace(/\/index\.(?:html?|php)$/i, '/');
    return isHomepageUrl(at.href) || isCountryFront(at.pathname);
  } catch {
    return false;
  }
}

/** Webflow numbers the pages of a list under a parameter of the list's own: `?935c2264_page=8` */
const WEBFLOW_PAGE = /^[0-9a-f]{8}_page$/;

/** Whether an address is a page of such a list, and nothing else */
export function isWebflowPage(url: string): boolean {
  const names = URL.canParse(url) ? [...new URL(url).searchParams.keys()] : [];
  return names.length > 0 && names.every((name) => WEBFLOW_PAGE.test(name));
}

/**
 * Why a page is linked from the header or a pager, by a logo or a number, and
 * should be: said in place of a finding. Undefined for every other page.
 */
export function linkedByDesign(context: AuditContext): string | undefined {
  if (isFrontPage(finalUrlOf(context))) return 'A homepage is linked from the header by design';
  const { $, headers, url } = context;
  // `/blog/2` too, when the page itself says that the number counts pages
  const series = readPagination({ $, headers, url, finalUrl: finalUrlOf(context), baseUrl: baseUrlOf(context) });
  // One that names the unnumbered address as its canonical may be a place on that page (`/topic/107/2`)
  const place = series?.bare && context.site && canonicalElsewhere(context.site, url) !== undefined;
  if ((series?.pageNumber !== undefined && !place) || isWebflowPage(finalUrlOf(context))) return 'A page of a series is linked by its number, from the pager, by design';
  return undefined;
}

/** Where a refresh of no delay sends the visitor; undefined for a delayed one, and one that reloads the page */
export function instantTarget(refreshValue: string | undefined): string | undefined {
  const refresh = parseRefresh(refreshValue ?? '');
  return refresh?.delay === 0 ? refresh.targetUrl : undefined;
}

/** Where the page's meta refresh of no delay leads */
export function sendsOnTo({ $ }: AuditContext): string | undefined {
  return instantTarget($('meta[http-equiv="refresh" i]').first().attr('content'));
}

/** Whether the page only sends its visitors on, with a meta refresh of no delay: body copy should link the page it leads to */
export function sendsOn(context: AuditContext): boolean {
  return sendsOnTo(context) !== undefined;
}
