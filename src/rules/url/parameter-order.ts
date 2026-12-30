import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { writtenSiteUrls } from './written-urls.js';
import { agree, counted } from '../count.js';

/** How many paths to list in details */
const MAX_LISTED = 10;

/**
 * Rule: One order for a URL's query parameters
 *
 * `/shop?color=red&size=m` and `/shop?size=m&color=red` are two URLs to a
 * search engine, though a server answers both with the same page. A site that
 * writes both makes crawlers fetch the page twice and splits its signals over
 * the two, until a canonical brings them together. Google Search Central
 * names this among the duplicate-URL causes it asks sites to avoid ("URL
 * structure best practices", the parameter-ordering example, and
 * "Consolidate duplicate URLs").
 *
 * A crawl sorts every URL's parameters before it requests it, so the two
 * forms merge silently there; this reads the page's own URL and links as
 * written. Advisory: the cost is crawl effort and split signals until a
 * canonical consolidates them, not a broken page.
 */
export const parameterOrderRule = defineRule({
  id: 'url-parameter-order',
  name: 'One Order for Query Parameters',
  description:
    'Checks that the page and its links write each URL\'s query parameters in one order, so a page is not reachable under several URLs',
  category: 'url',
  weight: 3,
  advisory: true,
  run: (context: AuditContext) => {
    const { own, linked } = writtenSiteUrls(context);
    // Each path with its parameters, by the set they form: two written
    // forms with the same set are the same request in another order
    const forms = new Map<string, Set<string>>();
    let withParameters = 0;
    for (const url of [own, ...linked]) {
      const parsed = splitQuery(url);
      if (!parsed || parsed.pairs.length < 2) continue;
      withParameters++;
      const key = `${parsed.path}?${[...parsed.pairs].sort().join('&')}`;
      const written = forms.get(key) ?? new Set<string>();
      written.add(`${parsed.path}?${parsed.pairs.join('&')}`);
      forms.set(key, written);
    }

    const reordered = [...forms.values()].filter((written) => written.size > 1).map((written) => [...written]);
    if (reordered.length === 0) {
      return pass('url-parameter-order', 'Each URL is written with its query parameters in one order', {
        urlsWithParametersChecked: withParameters,
      });
    }

    return warn(
      'url-parameter-order',
      `${counted(reordered.length, 'URL')} ${agree(reordered.length, 'is', 'are')} written with ${agree(reordered.length, 'its', 'their')} query parameters in more than one order`,
      {
        reorderedCount: reordered.length,
        reordered: reordered.slice(0, MAX_LISTED),
        urlsWithParametersChecked: withParameters,
      }
    );
  },
});

/** A URL's origin and path, and its query pairs in written order; null for no query */
function splitQuery(url: string): { path: string; pairs: string[] } | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const query = parsed.search.slice(1);
  if (!query) return null;
  return { path: `${parsed.origin}${parsed.pathname}`, pairs: query.split('&').filter(Boolean) };
}
