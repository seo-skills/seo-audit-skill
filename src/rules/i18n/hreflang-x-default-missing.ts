import type { AuditContext, SiteContext, SitemapEntry } from '../../types.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { staysOutOfSearch } from '../../pages/indexability.js';
import { addressOf, listedUrls, oncePerCrawl, oncePerList, pageEligibility } from '../../site/groups.js';
import { agree, counted, every } from '../count.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { isCountryCode, isHreflangCode, isRegionCode, isXDefault, severalLanguages } from './language-tag.js';

const ID = 'i18n-hreflang-x-default-missing';

/** An hreflang code and the address it names */
type Annotation = readonly [code: string, url: string];

/**
 * The codes the versions stand for. `eu` is Basque, and shops write it for
 * Europe: where the address says `/en-eu/`, the page is English for that region.
 * Only a code that can be a place is read so: `en` at `/ca-en/` stays English.
 * A folder can also be written country first, as `/ch-fr/`: it is taken for
 * language first when its first part is no country, or a language of this set.
 */
function codesOf(versions: readonly Annotation[]): string[] {
  const languages = new Set(versions.map(([code]) => code.toLowerCase().split('-')[0]!));
  return versions.map(([code, url]) => {
    const written = code.toLowerCase();
    const folder = new URL(url).pathname.toLowerCase().split('/')[1] ?? '';
    if (!isRegionCode(written) || !isHreflangCode(folder) || !folder.endsWith(`-${written}`)) return written;
    const first = folder.split('-')[0]!;
    return !isCountryCode(first) || languages.has(first) ? folder : written;
  });
}

/**
 * Whether a set of versions is one a fallback belongs to, and has it.
 *
 * `none`: fewer than two languages at two addresses. The regions of one
 * language (`en-US`, `en-GB`) are no such set: for those Google asks for "a
 * catchall URL for geographically unspecified users of that language", a plain
 * `en`, and an `x-default` is for the visitor whose language is not there at all.
 */
function fallbackOf(annotations: readonly Annotation[]): 'none' | 'named' | 'missing' {
  const versions = annotations.filter(([code]) => isHreflangCode(code) && !isXDefault(code));
  const several = severalLanguages(codesOf(versions)) && new Set(versions.map(([, url]) => url)).size > 1;
  if (!several) return 'none';
  return annotations.some(([code]) => isXDefault(code)) ? 'named' : 'missing';
}

/** The page's own annotations, as the crawl's page records hold them */
function annotationsOf(context: AuditContext): Annotation[] {
  return context.$('link[rel="alternate"][hreflang]').toArray().flatMap((el): Annotation[] => {
    const code = context.$(el).attr('hreflang')?.trim();
    const href = context.$(el).attr('href');
    const base = baseUrlOf(context);
    return code && href && URL.canParse(href, base) ? [[code, new URL(href, base).href]] : [];
  });
}

/**
 * The indexable pages of the crawl that list several languages, those without
 * a fallback, and the one page that says so for all of them: the start page
 * when it is one, else the first by address.
 */
const missingInCrawl = oncePerCrawl((site: SiteContext) => {
  const found: string[] = [];
  let listing = 0;
  for (const [url, info] of site.pages ?? []) {
    const fallback = fallbackOf(Object.entries(info.hreflangOut));
    if (fallback === 'none' || !pageEligibility(site, url, { includePaginated: true }).eligible) continue;
    listing++;
    if (fallback === 'missing') found.push(url);
  }
  const missing = new Set(found.sort());
  return { missing, listing, saidOn: missing.has(site.entryUrl) ? site.entryUrl : found[0] };
});

/** Whether the sitemap names a fallback for any page: hreflang may be declared there instead */
const sitemapNamesFallback = oncePerList((entries: SitemapEntry[], _given: undefined) =>
  entries.some(({ alternates }) => alternates?.some(({ hreflang }) => isXDefault(hreflang.trim())))
);

/**
 * Rule: a language set without x-default (advisory)
 *
 * Google, "Tell Google about localized versions of your page"
 * (https://developers.google.com/search/docs/specialty/international/localized-versions):
 * "Consider adding a fallback page for unmatched languages, especially on
 * language/country selectors or auto-redirecting home pages." "The reserved
 * x-default value is used when no other language/region matches the user's
 * browser setting." A suggestion, so it never moves a score.
 *
 * Hreflang comes from a template, so what one page lacks they all lack. A crawl
 * says it once, on one page, with how many pages it is about. `i18n-hreflang-x-default`
 * is another question: whether a language shares its address with the fallback.
 */
export const hreflangXDefaultMissingRule = defineRule({
  id: ID,
  name: 'Language Versions Without x-default',
  description: 'Notes, once for the site, that pages with versions in several languages name no x-default for everyone else',
  category: 'i18n',
  weight: 1,
  advisory: true,
  run: (context: AuditContext) => {
    const { site } = context;
    if ((context.headers['link'] ?? '').toLowerCase().includes('x-default')) {
      return pass(ID, 'The HTTP Link header names an x-default');
    }

    let missing = 1;
    let listing = 1;
    let pages: string[] = [context.url];
    if (site?.pages) {
      const crawl = missingInCrawl(site);
      const key = site.normalize(context.url);
      if (key !== crawl.saidOn) {
        return crawl.missing.has(key)
          ? pass(ID, `No x-default on this page either; the finding is on ${addressOf(site, crawl.saidOn!)}, once for the site`, { saidOn: addressOf(site, crawl.saidOn!) })
          : pass(ID, 'This page needs no x-default, or names one');
      }
      missing = crawl.missing.size;
      listing = crawl.listing;
      pages = listedUrls([...crawl.missing]).urls.map((page) => addressOf(site, page));
    } else {
      // Google shows none of its versions for it, so nobody needs a fallback; a crawl leaves it out too
      if (staysOutOfSearch(context)) return pass(ID, 'This page is noindex, so a search engine picks no language version of it');
      const fallback = fallbackOf(annotationsOf(context));
      if (fallback === 'none') return pass(ID, 'This page lists no versions in several languages');
      if (fallback === 'named') return pass(ID, 'The language versions of this page come with an x-default');
    }
    if (context.sitemapEntries && sitemapNamesFallback(context.sitemapEntries, undefined)) {
      return pass(ID, 'The sitemap names an x-default');
    }

    const subject = missing === listing ? every(listing, 'crawled page') : `${missing} of the ${counted(listing, 'crawled page')}`;
    const where = site?.pages ? `${subject} that ${agree(listing, 'lists', 'list')} versions in several languages ${agree(missing, 'names', 'name')} no x-default` : 'This page lists versions in several languages and names no x-default';
    return warn(ID, `${where}: a visitor whose language is not among them has no page chosen for them`, {
      pagesWithout: missing,
      pagesWithVersions: listing,
      pages,
      recommendation:
        'Add <link rel="alternate" hreflang="x-default" href="..."> to each set, with the page meant for everyone else: a language selector, or the version most visitors can read. Leave it out if no page is meant for them',
    });
  },
});
