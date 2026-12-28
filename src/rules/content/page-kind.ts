import type { CheerioAPI } from 'cheerio';
import { extractJsonLdScripts } from '../schema/utils.js';

export type PageKind = 'article' | 'product' | 'other';

const ARTICLE = new Set(['Article', 'NewsArticle', 'BlogPosting', 'TechArticle', 'ScholarlyArticle']);
const PRODUCT = new Set(['Product']);

/**
 * Coarse kind for comparing a page with others like it.
 * Schema type wins. The path is only a fallback.
 */
export function pageKindFrom(types: string[], url: string): PageKind {
  if (types.some((type) => ARTICLE.has(type))) return 'article';
  if (types.some((type) => PRODUCT.has(type))) return 'product';
  try {
    const path = new URL(url).pathname.toLowerCase();
    if (/\/(blog|news|articles|posts)(\/|$)/.test(path)) return 'article';
    if (/\/(product|products|shop)(\/|$)/.test(path)) return 'product';
  } catch {
    // A URL that does not parse stays "other".
  }
  return 'other';
}

/** Sections and listings that live under an article path without being articles */
const LISTING_SEGMENT = /^(?:category|categories|tag|tags|topic|topics|author|authors|page|search|archive|archives|\d{1,4})$/i;

/** Whether a URL is a category, tag, author or archive listing: `/blog/category/news`, `/blog-category/news`, `/authors` */
export function isListingUrl(url: string): boolean {
  try {
    return new URL(url).pathname
      .split('/')
      .some((segment) => (LISTING_SEGMENT.test(segment) && !/^\d/.test(segment)) || /^(?:blog|news|post)-(?:category|tag|author)$/i.test(segment));
  } catch {
    return false;
  }
}

/**
 * Whether this page is itself an article: its own JSON-LD (not a list it
 * carries) or `og:type` says so, or its URL is an entry inside a blog or news
 * section. Bylines, dates and editorial policies are asked of articles; a
 * homepage, a pricing page or the blog's index has no author to name.
 */
export function isArticlePage($: CheerioAPI, url: string): boolean {
  for (const script of extractJsonLdScripts($)) {
    const top = Array.isArray(script) ? script : [script];
    const nodes = top.flatMap((node) => {
      const graph = (node as Record<string, unknown> | null)?.['@graph'];
      return Array.isArray(graph) ? [node, ...graph] : [node];
    });
    for (const node of nodes) {
      const type = (node as Record<string, unknown> | null)?.['@type'];
      if ((Array.isArray(type) ? type : [type]).some((t) => typeof t === 'string' && ARTICLE.has(t))) return true;
    }
  }
  // WordPress SEO plugins write og:type "article" on every page, a landing page
  // too, and the publication time only on posts
  if (
    $('meta[property="og:type" i]').first().attr('content')?.trim().toLowerCase() === 'article' &&
    $('meta[property="article:published_time" i]').length > 0
  ) {
    return true;
  }
  try {
    const segments = new URL(url).pathname.split('/').filter(Boolean);
    const section = segments.findIndex((segment) => /^(?:blog|news|articles|posts)$/i.test(segment));
    const rest = section === -1 ? [] : segments.slice(section + 1);
    return rest.length > 0 && !rest.some((segment) => LISTING_SEGMENT.test(segment));
  } catch {
    return false;
  }
}

/** Sections that hold articles beside courses, tools and downloads */
const GUIDE_SECTION = /^(?:guides?|learn|resources|insights)$/i;

/** An address that names a legal text, a price list or a tool, by its first or last word */
const NAMES_NO_ARTICLE =
  /^(?:terms|privacy|legal|cookies?|gdpr|dpa|imprint|impressum|pricing|careers?)(?:-|$)|(?:^|-)(?:policy|policies|terms|agreement|pricing|handbook|calculators?|generators?|checkers?|converters?|tools?|templates?|demo)$/i;

const CHROME = 'nav, header, footer, aside, dialog, noscript, template, [hidden], [aria-hidden="true"]';
/** Fields a visitor works with; a search, newsletter or comment form is on articles too */
const TOOL_FIELDS = 'input:not([type="hidden"]):not([type="email"]):not([type="search"]):not([type="submit"]), select, textarea';
/** A page folded into this many parts is a landing page with its questions, not running text */
const MANY_FOLDS = 12;

/** Words in paragraphs of 30 words or more, outside the page's chrome */
function runningWords($: CheerioAPI): number {
  let total = 0;
  $('p').each((_, el) => {
    const words = $(el).text().trim().split(/\s+/).length;
    if (words >= 30 && $(el).closest(CHROME).length === 0) total += words;
  });
  return total;
}

/**
 * Whether a reader would call this page an article, marked up or not: what
 * {@link isArticlePage} accepts, an entry of a guides section, or a page at any
 * address with one H1, several H2s and long running text. An article that
 * nowhere says it is one is the likeliest to name no author and no date.
 *
 * Legal texts, prices, tools, short page names (`/about`, `/alternatives`)
 * and the homepage are left out however much they say.
 */
export function readsAsArticle($: CheerioAPI, url: string): boolean {
  if (isArticlePage($, url)) return true;
  let segments: string[];
  try {
    segments = decodeURI(new URL(url).pathname).split('/').filter(Boolean);
  } catch {
    return false;
  }
  if (segments.length === 0 || isHomepageUrl(url) || $('h1').length !== 1) return false;
  if (segments.some((segment) => LISTING_SEGMENT.test(segment) || NAMES_NO_ARTICLE.test(segment))) return false;
  if ($(TOOL_FIELDS).toArray().some((el) => $(el).closest(`${CHROME}, [id*="comment" i], [class*="comment" i]`).length === 0)) return false;

  const section = segments.findIndex((segment) => GUIDE_SECTION.test(segment));
  if (section !== -1 && section < segments.length - 1) return runningWords($) >= 150;

  // A post's address says what it is about; one or two words name a section
  const slug = segments[segments.length - 1];
  if (slug.split(/[-_]+/).length < 3 && /^[\x00-\x7f]*$/.test(slug)) return false;
  return $('h2').length >= 3 && $('details, [aria-expanded]').length < MANY_FOLDS && runningWords($) >= 700;
}

const LANGUAGES = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
const REGIONS = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });

const isLanguage = (code: string): boolean => LANGUAGES.of(code) !== undefined;
const isRegion = (code: string): boolean => REGIONS.of(code.toUpperCase()) !== undefined;

/**
 * `/`, or the front page of one language or country: `/de`, `/pt-br/`, and
 * `/gb/en/` with the country first. `/js/` is a page, not a language; `/en/ai/`
 * is one too, though `ai` is Anguilla.
 */
export function isHomepageUrl(url: string): boolean {
  try {
    const { pathname } = new URL(url);
    if (pathname === '/') return true;
    const one = pathname.match(/^\/([a-z]{2})(?:[-_][a-z]{2,4})?\/?$/i);
    if (one) return isLanguage(one[1]) || isRegion(one[1]);
    const two = pathname.match(/^\/([a-z]{2})\/([a-z]{2})\/?$/i);
    return two !== null && isRegion(two[1]) && isLanguage(two[2]);
  } catch {
    return false;
  }
}
