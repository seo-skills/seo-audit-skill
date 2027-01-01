import type { AuditContext } from '../../types.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { readPagination } from '../../pages/indexability.js';
import { canonicalElsewhere } from '../../site/groups.js';
import { parseRefresh } from '../redirect/refresh.js';
import { headingsOf } from '../../pages/error-screen.js';
import { isHomepageUrl } from '../content/page-kind.js';
import { foldAccents } from '../eeat/fold-accents.js';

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

/** One path segment that names the page after a form, whole: `/thank-you-for-being-a-friend` is a post */
const THANKS = /^(?:thanks?|thank-?you|thankyou|tesekkur(?:ler)?|danke|vielen-dank|merci|gracias|obrigad[oa]|grazie|bedankt)(?:-?(?:page|sayfasi|seite|download|contact|subscribe|newsletter|form))?(?:\.\w{2,5})?$/i;

/** What the title or H1 of such a page says: thanks for something done, or that it was sent */
const SENT =
  /\bthank(?:s| you)\b.*\b(?:for (?:your|contacting|subscribing|signing|registering|downloading|joining|getting)|we)\b|\b(?:has been|was|successfully) (?:sent|submitted|received)\b|gonderildi|alindi|tesekkur|\b(?:gesendet|ubermittelt|vielen dank)\b|\bmerci (?:pour|de)\b|\benvoye|\bgracias por\b|\benviad[oa]\b|\bobrigad[oa] por\b|\bgrazie per\b|\binviat[oa]\b|\bbedankt voor\b|\bverzonden\b|送信|ありがとう/i;

/** Whether a page is the one a visitor sees after sending a form: its address and its heading both say so */
export function followsAForm(context: AuditContext): boolean {
  const url = finalUrlOf(context);
  if (!URL.canParse(url) || !new URL(url).pathname.split('/').some((segment) => THANKS.test(segment))) return false;
  const { title, h1 } = headingsOf(context.$);
  return [title, h1].some((text) => SENT.test(text) || SENT.test(foldAccents(text).replace(/ı/g, 'i')));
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
