import { advisedAddress } from '../../shared/advised-address.js';
import type { AuditContext } from '../../types.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { readCanonical } from '../../pages/indexability.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { extractJsonLdScripts, extractTypedItems } from './utils.js';

const ID = 'schema-main-entity-page';

/** Host without www, and path without its last slash: how an address is written is other rules' subject */
export function pageKey(url: URL): string {
  let path = url.pathname;
  try {
    path = decodeURI(path);
  } catch {
    // A malformed escape is compared as written
  }
  return `${url.hostname.toLowerCase().replace(/^www\./, '')}${path.replace(/\/+$/, '')}`;
}

/** Whether a query of `url` holds the last part of the other address, as `/?profile=ada` does of `/profile/ada/` */
function isNamedInQuery(url: URL, address: URL): boolean {
  const name = pageKey(address).split('/').at(-1);
  return address.pathname !== '/' && [...url.searchParams.values()].some((value) => value === name);
}

/** The addresses a property names: a URL, or a node with an @id or url; several when it is a list */
function addressesIn(value: unknown, base: string): URL[] {
  return [value].flat().flatMap((entry) => {
    const node = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : undefined;
    const text = node ? (node['@id'] ?? node.url) : entry;
    if (typeof text !== 'string' || !text.trim() || !URL.canParse(text.trim(), base)) return [];
    const url = new URL(text.trim(), base);
    return /^https?:$/.test(url.protocol) ? [url] : [];
  });
}

/**
 * Rule: mainEntityOfPage names this page
 *
 * The property says which page an article is the subject of. A template that
 * builds the address without the language folder names a page that is not this
 * one, on every page it prints.
 *
 * Held against the page's address and its canonical; for a page reached by a
 * query that has no canonical, against its og:url too. Not judged: an item about
 * another page, whose own `url` is that page's and which this page links to (a
 * list describing its articles); a page whose items name several pages; and
 * another site's address, which a republished article may rightly name.
 */
export const mainEntityPageRule = defineRule({
  id: ID,
  name: 'mainEntityOfPage Address',
  description: 'Checks that mainEntityOfPage in JSON-LD names this page or its canonical',
  category: 'schema',
  weight: 3,
  advisory: true,
  run: (context: AuditContext) => {
    const { $, headers, url } = context;
    const finalUrl = finalUrlOf(context);
    const base = baseUrlOf(context);
    const canonical = readCanonical({ $, headers, url, finalUrl, baseUrl: base });
    const own = [url, finalUrl, canonical].filter((address): address is string => !!address && URL.canParse(address) && /^https?:/i.test(address)).map((address) => new URL(address));
    const ownKeys = new Set(own.map(pageKey));
    const ownHosts = new Set(own.map((address) => pageKey(new URL('/', address))));

    const linked = new Set(context.links.filter((link) => URL.canParse(link.href, base)).map((link) => pageKey(new URL(link.href, base))));
    const named = new Map<string, URL>();
    for (const script of extractJsonLdScripts($)) {
      for (const item of extractTypedItems(script)) {
        if (item.within) continue;
        const itemUrls = new Set(addressesIn(item.data.url, base).map(pageKey));
        for (const address of addressesIn(item.data.mainEntityOfPage, base)) {
          const key = pageKey(address);
          if (ownKeys.has(key) || !itemUrls.has(key) || !linked.has(key)) named.set(key, address);
        }
      }
    }

    if (named.size === 0) return notMeasured(ID, 'No mainEntityOfPage address in the JSON-LD of this page', undefined, 'not-applicable');
    if ([...named.keys()].some((key) => ownKeys.has(key))) return pass(ID, 'mainEntityOfPage names this page');
    const [address] = named.values();
    if (named.size > 1) return notMeasured(ID, 'The JSON-LD names several pages, so it describes a list and not this page', undefined, 'not-applicable');
    if (!ownHosts.has(pageKey(new URL('/', address)))) {
      return pass(ID, `mainEntityOfPage names a page of another site: ${address.href}`);
    }

    // `/?profile=ada` is `/profile/ada/` when og:url says so too. Without a canonical nothing else states it
    const ogUrl = $('meta[property="og:url" i]').first().attr('content')?.trim();
    if (!canonical && ogUrl && URL.canParse(ogUrl, base) && pageKey(new URL(ogUrl, base)) === pageKey(address) && isNamedInQuery(new URL(finalUrl), address)) {
      return pass(ID, `mainEntityOfPage names the address the page gives in og:url: ${address.href}`);
    }

    const expected = canonical ?? finalUrl;
    return warn(ID, `mainEntityOfPage names another address than this page: ${address.href}`, {
      mainEntityOfPage: address.href,
      expected,
      recommendation: canonical
        ? `Set mainEntityOfPage to the page's canonical address, ${advisedAddress(expected)}`
        : `The page has no canonical: decide which address is its own, and give it in the canonical and in mainEntityOfPage. It was read at ${advisedAddress(expected)}`,
    });
  },
});
