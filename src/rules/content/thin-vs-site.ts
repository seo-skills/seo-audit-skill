import type { AuditContext, SiteContext, SitePageInfo } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { foldersOf } from './utils/sections.js';
import { addressOf, canonicalElsewhere, noPageHere } from '../../site/groups.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { staysOutOfSearch } from '../../pages/indexability.js';
import { CONTACT_OR_DEMO, isVisitorUrl } from '../visitor-url.js';
import { canonicalLanding, landingKey, redirectsTo } from '../../site/redirect-aliases.js';
import { countWords, extractMainContent } from './utils/text-extractor.js';
import { forwardsTo, textIsInScript } from './utils/unread-page.js';
import { isHomepageUrl, isListingUrl, listsOtherPages, pageKindFrom, type PageKind } from './page-kind.js';

/** Below this many siblings of the same kind, a median is noise. */
const MIN_SAMPLE = 4;

/** Pages this short in the median (lists of topics, tools) say nothing of how long a page should be */
const MIN_TYPICAL = 100;

/** This many crawled pages directly under a page's address make it their index */
const MIN_CHILDREN = 3;

/** This many links to pages under its own address say the same before the crawl reads them */
const MIN_LISTED = 5;

/** Sign-in and legal pages are as long as their form or their law needs, and an error page as its apology */
const FORM_OR_LEGAL =
  /^(?:log-?in|sign-?(?:in|up)|register|(?:lost|forgot|reset)-?password|404|resend-?activation|terms|privacy|legal|cookies?|gdpr|imprint|impressum)(?:-|$)|(?:^|-)policy(?:-|$)/i;

/** `/auth/` is a sign-in form; `/docs/auth/` and `/auth-explained` may be texts about one */
const SIGN_IN_FOLDER = /^auth$/;

/** The first folder a page sits in, or null for a page at the top level */
function sectionOf(url: string): string | null {
  const folders = foldersOf(url);
  return folders.length > 1 ? folders[0] : null;
}

/** The host that serves a page: a help centre's articles are no yardstick for the blog's */
const hostOf = (url: string): string => (URL.canParse(url) ? new URL(url).host : '');

interface SiteLengths {
  /** Word counts by kind, by host and kind, and by host, kind and section */
  samples: Map<string, number[]>;
  /** The same with the lists among them */
  withLists: Map<string, number[]>;
  /** The usual length of each group, worked out when a page first asks */
  medians: Map<string, number>;
  /** Crawled pages directly under each address */
  children: Map<string, number>;
  /** Addresses with a later page of their own, `?page=2` or `/page/2`: lists, but for an article in parts */
  series: Set<string>;
  /** Every host with a page that was counted */
  hosts: Set<string>;
}

/** Grouped once per crawl: every page asks. A URL that redirects still counts as an address under its folder. */
const lengthsCache = new WeakMap<NonNullable<SiteContext['pages']>, SiteLengths>();

/** A URL without its query and closing slash */
const folderOf = (url: string): string => url.replace(/[?#].*$/, '').replace(/\/+$/, '');
/** The address a later page of a series continues: `/blog/tools?page=2` and `/blog/tools/page/2` are `/blog/tools` */
const seriesOf = (url: string): string => folderOf(url).replace(/\/page\/\d+$/i, '');
const parentOf = (url: string): string => folderOf(url).replace(/\/[^/]*$/, '');

/** What a search or a filter puts in the address */
const SEARCH_PARAM = /^(?:q|s|query|search|searchtext|keywords?|filters?|sort|orderby|ara|arama|filtre(?:ler)?|suche)$/i;

/**
 * Whether an address is one more view of a list: the results of a search, a
 * later page, a filter over a page the crawl has read without it. Hundreds of
 * them would set the norm for the pages somebody wrote.
 */
function isListView(site: SiteContext, pages: NonNullable<SiteContext['pages']>, url: string): boolean {
  if (isListingUrl(url) || pages.get(url)?.isPaginated) return true;
  if (!URL.canParse(url)) return false;
  const { search, searchParams } = new URL(url);
  if (search === '') return false;
  return [...searchParams.keys()].some((name) => SEARCH_PARAM.test(name)) || pages.has(site.normalize(url.replace(/[?#].*$/, '')));
}

/** Whether a page's own content, not its menus, links to several pages under its address */
function listsItsChildren(context: AuditContext, url: string): boolean {
  const below = `${folderOf(url)}/`;
  const listed = context.links.filter((link) => link.inChrome !== true && link.href.startsWith(below)).map((link) => folderOf(link.href));
  return new Set(listed).size >= MIN_LISTED;
}

const withoutWww = (url: string): string => url.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '');

/**
 * The other page a canonical names. One that differs in `www.` or `https:` alone
 * and was not crawled is this page: its words are counted nowhere else.
 */
function copyOf(site: SiteContext, url: string): string | undefined {
  const canonical = canonicalElsewhere(site, url);
  if (canonical === undefined) return undefined;
  const isSamePage = withoutWww(canonical) === withoutWww(url) && !site.pages?.has(canonicalLanding(site, canonical));
  return isSamePage ? undefined : canonical;
}

/** Whether later pages of the series continue this address, and it is no article in parts */
function isSeries({ series }: SiteLengths, info: SitePageInfo | undefined, url: string): boolean {
  return series.has(folderOf(url)) && !info?.schemaNodes?.some(({ types }) => pageKindFrom(types, '') === 'article');
}

function lengthsOf(site: SiteContext, pages: NonNullable<SiteContext['pages']>): SiteLengths {
  const cached = lengthsCache.get(pages);
  if (cached) return cached;
  const lengths: SiteLengths = { samples: new Map(), withLists: new Map(), medians: new Map(), children: new Map(), series: new Set(), hosts: new Set() };
  for (const [url, info] of pages) {
    const parent = parentOf(url);
    lengths.children.set(parent, (lengths.children.get(parent) ?? 0) + 1);
    if (info.isPaginated) lengths.series.add(seriesOf(url));
  }
  for (const [url, info] of pages) {
    // The words of the page it leads to, counted there; an error page's are no page's length
    if (typeof info.wordCount !== 'number' || redirectsTo(site, url) !== undefined || noPageHere(site, url) !== undefined) continue;
    // A copy that names another page is that page's words again
    if (copyOf(site, url) !== undefined) continue;
    const kind = info.pageKind ?? 'other';
    const landed = landingKey(site, url);
    const section = sectionOf(landed);
    const host = hostOf(landed);
    lengths.hosts.add(host);
    const isList = isListView(site, pages, url) || (lengths.children.get(folderOf(url)) ?? 0) >= MIN_CHILDREN || isSeries(lengths, info, url);
    for (const key of [kind, `${host} ${kind}`, ...(section === null ? [] : [`${host} ${kind} ${section}`])]) {
      for (const group of isList ? [lengths.withLists] : [lengths.withLists, lengths.samples]) {
        const sample = group.get(key);
        if (sample) sample.push(info.wordCount);
        else group.set(key, [info.wordCount]);
      }
    }
  }
  lengthsCache.set(pages, lengths);
  return lengths;
}

/** A page this far under its kind's median is the outlier. */
const OUTLIER_RATIO = 0.5;

/**
 * Pages of kind "other" outside a section of their own are a hub, a licence and
 * an events calendar beside each other: their median is no page's norm. Only a
 * page that is next to empty beside them stands out.
 */
const OUTLIER_RATIO_UNLIKE = 0.25;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Rule: Thin against the site's own pages of the same kind
 *
 * A 200-word product page is normal when the other product pages are that
 * length. The same count on an article site whose articles run to 1,200
 * words is the outlier. A page is held to its own section where the crawl read
 * enough of it: a help article is not a short blog post, and a customer story
 * is not a guide. In a crawl of several hosts it is held to its own host.
 * Indexes, search results, contact and demo pages and legal texts are not
 * compared, nor do long lists raise the median. The absolute word-count rule still
 * applies on its own.
 */
export const thinVsSiteRule = defineRule({
  id: 'content-thin-vs-site',
  name: 'Thin Versus Site Norm',
  description: 'Checks that a page is not far shorter than the median page of the same kind',
  category: 'content',
  weight: 4,
  run: (context: AuditContext) => {
    const site = context.site;
    const pages = site?.pages;
    if (!pages || site.pageCount < MIN_SAMPLE) {
      return notMeasured(
        'content-thin-vs-site',
        'Comparing length with the rest of the site needs a crawl of at least four pages', undefined, 'needs-crawl'
      );
    }

    const missing = noPageHere(site, context.url);
    if (missing !== undefined) return notMeasured('content-thin-vs-site', `Not judged: ${missing}`, undefined, 'not-compared');

    const page = redirectsTo(site, context.url);
    if (page !== undefined) {
      return notMeasured('content-thin-vs-site', `Not compared: redirects to ${addressOf(site, page)}`, undefined, 'not-compared');
    }

    const canonical = copyOf(site, context.url);
    if (canonical !== undefined) {
      return notMeasured('content-thin-vs-site', `Not compared: its canonical names ${canonical}`, undefined, 'not-compared');
    }

    const target = forwardsTo(context);
    if (target !== null) {
      return notMeasured('content-thin-vs-site', `Not compared: forwards to ${target} at once`, undefined, 'not-compared');
    }
    if (textIsInScript(context.$)) {
      return notMeasured('content-thin-vs-site', "Not compared: a script writes this page's text, and lengths are compared in the HTML", undefined, 'not-compared');
    }

    const key = site.normalize(context.url);
    const own = pages.get(key);
    const kind: PageKind = own?.pageKind ?? pageKindFrom([], context.url);
    const words = own?.wordCount ?? countWords(extractMainContent(context.$));

    const lengths = lengthsOf(site, pages);
    const { samples, withLists, medians, children, hosts } = lengths;
    const medianOf = (group: string): number => {
      let middle = medians.get(group);
      if (middle === undefined) {
        // Long lists do not raise what is asked of a page, and leaving out short ones does not either
        const written = samples.get(group) ?? [];
        middle = median(withLists.get(group) ?? []);
        if (written.length >= MIN_SAMPLE) middle = Math.min(middle, median(written));
        medians.set(group, middle);
      }
      return middle;
    };
    const landed = landingKey(site, key);
    const section = sectionOf(landed);
    const host = hostOf(landed);
    const wide = `${host} ${kind}`;
    const inSection = section === null ? [] : (withLists.get(`${wide} ${section}`) ?? []);
    const ofKind = samples.get(wide) ?? [];
    // Held to its section only where that asks less than its host or the whole site does
    const bySection = inSection.length >= MIN_SAMPLE && medianOf(`${wide} ${section}`) < Math.max(medianOf(wide), medianOf(kind));
    const sample = bySection ? inSection : ofKind;
    const name = kind === 'other' ? '' : `${kind} `;
    const group = bySection ? `${name}pages under /${section}/` : `${name}pages of ${hosts.size > 1 ? host : 'the site'}`;
    const alike = bySection || kind !== 'other';

    if (sample.length < MIN_SAMPLE) {
      return pass('content-thin-vs-site', `Fewer than ${MIN_SAMPLE} ${name}pages${hosts.size > 1 ? ` of ${host}` : ''} to compare`, {
        kind,
        words,
        sample: sample.length,
      });
    }

    // A homepage is not held to the length of the pages it leads to
    if (isHomepageUrl(finalUrlOf(context), context.$)) {
      return pass('content-thin-vs-site', 'The homepage is not compared with the other pages', { kind, words });
    }

    const finalUrl = finalUrlOf(context);
    if (isListView(site, pages, key) || isListingUrl(finalUrl) || isSeries(lengths, own, key) || listsOtherPages(context.$, finalUrl) || (children.get(folderOf(key)) ?? 0) >= MIN_CHILDREN || listsItsChildren(context, finalUrl)) {
      return pass('content-thin-vs-site', 'A page that lists other pages is not compared with them', { kind, words });
    }
    const folders = foldersOf(finalUrl);
    if (folders.some((folder) => FORM_OR_LEGAL.test(folder) || CONTACT_OR_DEMO.test(folder)) || (folders.length === 1 && SIGN_IN_FOLDER.test(folders[0])) || isVisitorUrl(finalUrl)) {
      return pass('content-thin-vs-site', 'A contact, demo, sign-in or legal page is not compared with the other pages', { kind, words });
    }

    const typical = medianOf(bySection ? `${wide} ${section}` : wide);
    if (typical < MIN_TYPICAL) {
      return pass('content-thin-vs-site', `The ${group} have ${Math.round(typical)} words in the median, too few to compare with`, { kind, words, median: typical });
    }
    if (words >= typical * OUTLIER_RATIO) {
      return pass('content-thin-vs-site', `${words} words, not under half the ${Math.round(typical)} that the ${group} have in the median`, {
        kind,
        ...(bySection && { section }),
        words,
        median: typical,
      });
    }

    if (!alike && words > typical * OUTLIER_RATIO_UNLIKE) {
      return notMeasured(
        'content-thin-vs-site',
        `Not compared: ${words} words, and the crawl found no group of pages like this one to hold it to`,
        { kind, words, median: typical },
        'not-compared'
      );
    }

    if (staysOutOfSearch(context)) {
      return notMeasured('content-thin-vs-site', `Not judged: the page is noindex, so its ${words} words are not weighed in search`, { kind, words, median: typical }, 'not-applicable');
    }

    return warn(
      'content-thin-vs-site',
      `${words} words, ${alike ? 'under half' : 'a quarter or less of'} the ${Math.round(typical)} that the ${group} have in the median`,
      {
        kind,
        ...(bySection && { section }),
        words,
        median: typical,
        recommendation:
          'Read the page as a visitor would: does it say what they came for? Add what is missing, or join it with a page that covers the subject. Length is no aim in itself: a page that answers in fewer words is fine.',
      }
    );
  },
});
