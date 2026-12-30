import type { AuditContext } from '../../types.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { pageNumberInUrl } from '../../pages/indexability.js';
import { extractJsonLdScripts } from '../schema/utils.js';

/** The address without its page number: `/tag/life/page/1/` and `/tag/life/page/2/` are one list */
function listOf(url: string): string | undefined {
  const page = pageNumberInUrl(url);
  if (!page) return undefined;
  const at = new URL(url);
  if (page.method !== 'path') {
    for (const name of [...at.searchParams.keys()]) if (name.toLowerCase() === page.method) at.searchParams.delete(name);
  }
  const path = page.method === 'path' ? at.pathname.replace(/\/\d+(?=\/?(?:index\.\w+)?$)/, '') : at.pathname;
  return `${at.host}${path.replace(/\/+$/, '')}${at.search}`;
}

/** The links to pages of the same list: the number in the address, and the text */
function pagerLinks(context: AuditContext, pageUrl: string): Array<{ number: number; text: string }> {
  const own = listOf(pageUrl);
  const links: Array<{ number: number; text: string }> = [];
  if (own === undefined) return links;
  for (const el of context.$('a[href]').toArray()) {
    try {
      const href = new URL(context.$(el).attr('href')!.trim(), baseUrlOf(context)).href;
      const number = pageNumberInUrl(href)?.pageNumber;
      if (number !== undefined && listOf(href) === own) links.push({ number, text: context.$(el).text().trim() });
    } catch {
      // No address, so no page of the list
    }
  }
  return links;
}

/** The numbers of the pages of the same list that this page links to */
export function linkedPageNumbers(context: AuditContext, pageUrl: string): Set<number> {
  return new Set(pagerLinks(context, pageUrl).map(({ number }) => number));
}

/** Whether a list counts its pages from 0, so that `?page=1` is the second: it links to its `?page=0`, or its pager writes "3" on `?page=2` */
export function countsFromZero(context: AuditContext, pageUrl: string): boolean {
  const links = pagerLinks(context, pageUrl);
  if (links.some(({ number }) => number === 0)) return true;
  const written = links.filter(({ text }) => /^\d+$/.test(text));
  return written.length > 0 && written.every(({ number, text }) => Number(text) === number + 1);
}

const ITEM_TYPE = /^(?:Product|ProductGroup|Article|NewsArticle|BlogPosting)$/;
const LIST_TYPE = /^(?:ItemList|CollectionPage|SearchResultsPage)$/;

/**
 * Whether a numbered address is one product or article, whose number is left
 * over from the list it was opened from: `/shop/case?page=2` whose canonical is
 * `/shop/case`. Its own markup must name the item and no list, and it must link
 * to no other page of a list at its address.
 */
export function isOneItem(context: AuditContext, pageUrl: string, canonicalUrl: string | null | undefined): boolean {
  const page = pageNumberInUrl(pageUrl);
  if (!page || page.method === 'path' || !canonicalUrl || !URL.canParse(canonicalUrl) || pageNumberInUrl(canonicalUrl)) return false;
  const path = (url: string): string => new URL(url).host + new URL(url).pathname.replace(/\/+$/, '');
  if (path(pageUrl) !== path(canonicalUrl)) return false;

  const types = extractJsonLdScripts(context.$)
    .flat()
    .flatMap((node) => [node, (node as Record<string, unknown> | null)?.['@graph'] ?? []].flat())
    .flatMap((node) => (node as Record<string, unknown> | null)?.['@type'] ?? []) as unknown[];
  const named = (kind: RegExp): boolean => types.some((type) => typeof type === 'string' && kind.test(type));
  return named(ITEM_TYPE) && !named(LIST_TYPE) && ![...linkedPageNumbers(context, pageUrl)].some((number) => number !== page.pageNumber);
}
