/**
 * URLs of a crawl that only redirect to a page.
 *
 * A fetch follows redirects, so the record a crawl keeps for a URL that
 * redirects holds the title, text and links of the page it leads to. The URL
 * is an address of that page, not a page beside it: a check that compares
 * pages with each other must meet each page once, whatever URLs lead to it.
 *
 * One record speaks for a page: its own, when the crawl fetched it and it
 * answered 2xx, else that of one URL that redirects to it (the first by name),
 * which is then the only copy of the page the crawl has.
 */
import type { SiteContext } from '../types.js';

interface Aliases {
  /** URL that redirects → the page it ends at, for the URLs in the crawl */
  landing: Map<string, string>;
  /** Page → the key of the record that speaks for it, for pages with such URLs */
  speaker: Map<string, string>;
  /** Page → the URLs that redirect to it */
  leading: Map<string, string[]>;
  /** Records that repeat a page another record speaks for */
  repeated: Set<string>;
}

/** Per crawl: the redirects are the same map for every host's view of it */
const cache = new WeakMap<object, Aliases>();

function aliasesOf(site: SiteContext): Aliases | undefined {
  const redirects = site.redirectTargetByUrl;
  if (!redirects || redirects.size === 0) return undefined;
  const known = cache.get(redirects);
  if (known) return known;

  const landing = new Map<string, string>();
  const leading = new Map<string, string[]>();
  for (const url of redirects.keys()) {
    const seen = [url];
    let page = url;
    for (let next = redirects.get(page); next !== undefined; next = redirects.get(page)) {
      const back = seen.indexOf(next);
      // URLs that lead to each other are one page: the first by name stands for it
      if (back >= 0) {
        page = seen.slice(back).sort()[0]!;
        break;
      }
      seen.push(next);
      page = next;
    }
    if (page === url) continue;
    landing.set(url, page);
    const urls = leading.get(page);
    if (urls) urls.push(url);
    else leading.set(page, [url]);
  }

  const answered = (key: string) => {
    const info = site.pages?.get(key);
    return info !== undefined && !info.rateLimited && info.statusCode >= 200 && info.statusCode < 300;
  };
  const speaker = new Map<string, string>();
  const repeated = new Set<string>();
  for (const [page, urls] of leading) {
    urls.sort();
    const fetched = [page, ...urls].filter((key) => site.pages?.has(key));
    const speaks = fetched.find(answered) ?? fetched[0] ?? page;
    speaker.set(page, speaks);
    for (const key of [page, ...urls]) if (key !== speaks) repeated.add(key);
  }
  const aliases = { landing, speaker, leading, repeated };
  cache.set(redirects, aliases);
  return aliases;
}

/** The key of the page a URL leads to: its own, unless the crawl saw it redirect */
export function landingKey(site: SiteContext, url: string): string {
  const key = site.normalize(url);
  return aliasesOf(site)?.landing.get(key) ?? key;
}

/**
 * The key of the page a canonical leads to. Many canonicals name an address
 * the crawl did not fetch; what such an address answered is in
 * `site.canonicalEnds`, when the run asked it.
 */
export function canonicalLanding(site: SiteContext, canonical: string): string {
  const landed = landingKey(site, canonical);
  const end = site.canonicalEnds?.get(landed);
  return end === undefined ? landed : landingKey(site, end);
}

/** Whether the run knows what a canonical's address answers: the crawl fetched it, or it was asked */
export function canonicalWasAsked(site: SiteContext, canonical: string): boolean {
  const landed = landingKey(site, canonical);
  return site.pages?.has(landed) === true || landed !== site.normalize(canonical) || site.canonicalEnds?.has(landed) === true;
}

/**
 * The page a URL redirects to, when another record of the crawl speaks for
 * that page; undefined for a page, and for the one URL that stands in for a
 * page the crawl did not fetch itself.
 */
export function redirectsTo(site: SiteContext, url: string): string | undefined {
  const aliases = aliasesOf(site);
  if (!aliases) return undefined;
  const key = site.normalize(url);
  const page = aliases.landing.get(key) ?? key;
  const speaker = aliases.speaker.get(page);
  return speaker === undefined || speaker === key ? undefined : page;
}

/** Every key a page is reached under: the page's own, then the URLs that redirect to it */
export function addressesOf(site: SiteContext, url: string): string[] {
  const page = landingKey(site, url);
  return [page, ...(aliasesOf(site)?.leading.get(page) ?? [])];
}

const NONE: ReadonlySet<string> = new Set();

/** Keys of the records that repeat a page another record speaks for: their links are that page's, read again */
export function repeatedRecords(site: SiteContext): ReadonlySet<string> {
  return aliasesOf(site)?.repeated ?? NONE;
}

/**
 * Tells the records whose links to a URL count as links in from those that do
 * not: a record that repeats another's page, and the one that is the page the
 * URL names. The same reading as `linkingPageCount`, for whoever needs the
 * links themselves.
 */
export function linksInFrom(site: SiteContext, key: string): (from: string) => boolean {
  const aliases = aliasesOf(site);
  if (!aliases) return () => true;
  const speaker = aliases.speaker.get(key);
  return (from) => from !== speaker && !aliases.repeated.has(from);
}

/**
 * How many other pages link straight to a URL, each once however many URLs
 * redirect to it. Links to a URL that redirects here are not among them.
 */
export function linkingPageCount(site: SiteContext, key: string): number {
  const linkers = site.inboundLinksByUrl.get(key);
  if (!linkers) return 0;
  const aliases = aliasesOf(site);
  if (!aliases) return linkers.size;
  let count = linkers.size;
  const [few, many] = linkers.size < aliases.repeated.size ? [linkers, aliases.repeated] : [aliases.repeated, linkers];
  for (const from of few) if (many.has(from)) count--;
  // The one URL that stands in for the page itself is not another page
  const speaker = aliases.speaker.get(key);
  if (speaker !== undefined && speaker !== key && linkers.has(speaker)) count--;
  return count;
}
