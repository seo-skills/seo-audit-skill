import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { registrableDomain } from '../../crawler/scope.js';
import { oncePerDocument } from '../../pages/page-document.js';
import { extractJsonLdScripts } from '../schema/utils.js';
import { inMainContent, isLinkIndex, linkShare } from './utils/text-extractor.js';

export type PageKind = 'article' | 'product' | 'other';

const ARTICLE = new Set(['Article', 'NewsArticle', 'BlogPosting', 'TechArticle', 'ScholarlyArticle']);
const PRODUCT = new Set(['Product']);

/**
 * Whether these types of one page or node name an article. `APIReference` is a
 * TechArticle in schema.org's tree, so generators write both: a reference is
 * looked up, not read, and names no writer.
 */
export const statesArticle = (types: readonly unknown[]): boolean =>
  types.some((type) => typeof type === 'string' && ARTICLE.has(type)) && !types.includes('APIReference');

/**
 * Coarse kind for comparing a page with others like it.
 * Schema type wins. The path is only a fallback, and says nothing under
 * `/docs/`: `/docs/theme/blog` documents a blog.
 */
export function pageKindFrom(types: string[], url: string): PageKind {
  if (statesArticle(types)) return 'article';
  if (types.some((type) => PRODUCT.has(type))) return 'product';
  try {
    const path = new URL(url).pathname.toLowerCase();
    if (/\/docs\//.test(path)) return 'other';
    // A category's list under `/blog/` is as long as its list, too
    if (types.some((type) => LIST_PAGE_TYPES.has(type)) || (/\/(?:blog|news|articles|posts)\//.test(path) && isListingUrl(url))) return 'other';
    // An entry of the section: `/blog` itself lists them, and is as long as its list
    if (/\/(blog|news|articles|posts)\/[^/]/.test(path)) return 'article';
    if (/\/(product|products|shop)(\/|$)/.test(path)) return 'product';
  } catch {
    // A URL that does not parse stays "other".
  }
  return 'other';
}

/** Sections and listings that live under an article path without being articles, in the languages of `local-phrases.ts` */
const LISTING_SEGMENT = new RegExp(
  `^(?:${[
    'categor(?:y|ies)|tags?|topics?|authors?|page|search|archives?',
    // Without its accent or with it: "categorie", "catégories", "categoría"
    'kategori(?:e|en|ler)?|cat(?:e|é)gories?|categor(?:i|í)as?',
    'etiket(?:ler)?|etiquetas?|yazar(?:lar)?|ar(?:s|ş)iv(?:ler)?',
    'all-(?:articles|posts|news)',
    '\\d{1,4}',
  ].join('|')})$`,
  'i'
);

/** Named for a list only right after `/blog` or `/news`: elsewhere `/all` or `/role/engineer` may be anything */
const LISTING_IN_SECTION = /^(?:all|roles?|t(?:u|ü)m(?:u|ü))$/i;

/** A page that states one of these about itself is a list, whatever its address; `ItemList` stands on articles too */
const LIST_PAGE_TYPES = new Set(['CollectionPage', 'SearchResultsPage', 'Series', 'CreativeWorkSeries']);

/** The parts of an address's path as they read, not percent-encoded; throws where the address does not parse */
function segmentsOf(url: string): string[] {
  const { pathname } = new URL(url);
  try {
    return decodeURI(pathname).split('/').filter(Boolean);
  } catch {
    // A stray `%`: the path as it is written
    return pathname.split('/').filter(Boolean);
  }
}

/** Whether a URL is a category, tag, author or archive listing: `/blog/category/news`, `/blog-category/news`, `/authors` */
export function isListingUrl(url: string): boolean {
  try {
    return segmentsOf(url)
      .some((segment) => (LISTING_SEGMENT.test(segment) && !/^\d/.test(segment)) || /^(?:blog|news|post)-(?:category|tag|author)$/i.test(segment));
  } catch {
    return false;
  }
}

const DOCUMENTATION = /^(?:docs?|documentation|developers?|(?:api-)?reference)$/i;

/** Whether an address is one of a developer documentation: `docs.example.com`, `/docs/`, `/api-reference/` */
export function isDocumentationUrl(url: string): boolean {
  try {
    const { hostname, pathname } = new URL(url);
    return [hostname.split('.')[0], ...pathname.split('/')].some((part) => DOCUMENTATION.test(part));
  } catch {
    return false;
  }
}

/**
 * The addresses of this page to read words in: its own, and the one its
 * hreflang links give for English or for every other language. The words that
 * name a section, a legal text or a customer story are looked for in English,
 * and `/tr/musteri-hikayeleri/acme` is what `/customer-stories/acme` is. A page
 * is no translation of a homepage, though templates name one on every page.
 */
export function addressesOf($: CheerioAPI, url: string): string[] {
  const addresses = new Set([url]);
  $('link[rel~="alternate" i][hreflang]').each((_, el) => {
    if (!/^(?:en(?:-[a-z]+)?|x-default)$/i.test($(el).attr('hreflang')?.trim() ?? '')) return;
    const href = $(el).attr('href')?.trim();
    if (href && URL.canParse(href, url) && !isHomepageUrl(new URL(href, url).href)) addresses.add(new URL(href, url).href);
  });
  return [...addresses];
}

/** Words from which a WordPress page (not a post) may be an article */
const PAGE_ARTICLE_WORDS = 300;

/**
 * WordPress keeps posts and pages apart, and names the kind on `<body>`. SEO
 * plugins mark both Article, a pricing or a membership page too.
 */
function isShortWordPressPage($: CheerioAPI): boolean {
  return /(?:^|\s)page-id-\d+(?:\s|$)/.test($('body').attr('class') ?? '') && runningWords($) < PAGE_ARTICLE_WORDS;
}

/**
 * A page of a Shopify shop (`/pages/stores`), not a post of its blog, which is
 * under `/blogs/`. SEO apps mark both Article.
 */
export function isShortShopifyPage($: CheerioAPI, url: string): boolean {
  return URL.canParse(url) && /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/pages\/[^/]+\/?$/i.test(new URL(url).pathname) && $('[src*="/cdn/shop/"], [href*="/cdn/shop/"], [src*="cdn.shopify.com"], [href*="cdn.shopify.com"]').length > 0 && runningWords($) < PAGE_ARTICLE_WORDS;
}

/** What WordPress ("page") and Drupal ("basic page", a person's profile) write on the `<body>` of what is no post */
const CMS_PAGE = /(?:^|\s)(?:page-id-\d+|(?:page-)?node-type-(?:page|profile))(?:\s|$)/;

/**
 * Whether the site's system calls this a page, not a post, and its length or
 * its address bears that out: `/about/masthead`, a legal text, a job ad. A long
 * page whose address says what it is about may still be an article.
 */
export function isPlainCmsPage($: CheerioAPI, url: string): boolean {
  if (!CMS_PAGE.test($('body').attr('class') ?? '')) return false;
  if (runningWords($) < PAGE_ARTICLE_WORDS) return true;
  const segments = segmentsOf(url);
  return segments.some((segment) => NAMES_NO_ARTICLE.test(segment)) || namesSection(segments[segments.length - 1] ?? '');
}

/** What a page prints beside an article's title */
const DATE_OR_BYLINE = 'time, [itemprop="datePublished"], [itemprop="author"], [rel="author"], [class*="byline"], [class*="published"], [class*="post-date"], [class*="entry-date"], [class*="article-date"]';

/** Whether a date or a byline goes with the H1. One that goes with a lower heading dates a book or an event on a list, or another post */
export function goesWithH1($: CheerioAPI, el: Element): boolean {
  const { headed, withH1 } = headedBoxes($);
  let box: AnyNode | null = el.parent;
  while (box && !headed.has(box)) box = box.parent;
  return box !== null && withH1.has(box);
}

/** Every element around a heading, and those around an H1 */
const headedBoxes = oncePerDocument(($: CheerioAPI): { headed: ReadonlySet<AnyNode>; withH1: ReadonlySet<AnyNode> } => {
  const around = (selector: string): Set<AnyNode> => {
    const boxes = new Set<AnyNode>();
    for (const heading of $(selector).toArray()) {
      for (let box: AnyNode | null = heading.parent; box && !boxes.has(box); box = box.parent) boxes.add(box);
    }
    return boxes;
  };
  return { headed: around('h1, h2, h3, h4'), withH1: around('h1') };
});

function isDatedBesideH1($: CheerioAPI): boolean {
  return $(DATE_OR_BYLINE).toArray().some((el) => goesWithH1($, el as Element) && inMainContent($, el));
}

/**
 * Whether the page's make fits its claim to be one article. Some templates write
 * the meta tags of an article on every page: the homepage, the listings, the
 * newsletter's sign-up form. An article has an `<article>` around its H1, or
 * at least is not a listing and shows whose or of when it is.
 */
function showsOneArticle($: CheerioAPI, url: string): boolean {
  const articles = $('article');
  if (articles.toArray().some((el) => $(el).find('h1').length > 0)) return true;
  if (isHomepageUrl(url, $) || isListingUrl(url) || articles.length > 1) return false;
  return articles.length === 1 || isDatedBesideH1($) || $('meta[name="author" i]').length > 0 || hasTheMakeOfAnArticle($, url);
}

/**
 * Whether this page is itself an article: its own JSON-LD (not a list it
 * carries) says so, or `og:type` does and the page bears it out, or its URL is
 * an entry inside a blog or news section. A homepage never is, though a help
 * center's or a blog's template may mark it Article like the rest. Bylines, dates and editorial policies are asked of articles; a
 * homepage, a pricing page or the blog's index has no author to name.
 */
export function isArticlePage($: CheerioAPI, url: string): boolean {
  // A government marks the start page of a service Article too; it is where a visitor applies or looks something up
  if (isHomepageUrl(url, $) || topTypes($).has('GovernmentService')) return false;
  for (const script of extractJsonLdScripts($)) {
    const top = Array.isArray(script) ? script : [script];
    const nodes = top.flatMap((node) => {
      const graph = (node as Record<string, unknown> | null)?.['@graph'];
      return Array.isArray(graph) ? [node, ...graph] : [node];
    });
    for (const node of nodes) {
      const type = (node as Record<string, unknown> | null)?.['@type'];
      if (statesArticle(Array.isArray(type) ? type : [type]) && !isShortWordPressPage($) && !isShortShopifyPage($, url)) return true;
    }
  }
  // WordPress SEO plugins write og:type "article" on every page, a landing page
  // too, and the publication time only on posts
  if (
    $('meta[property="og:type" i]').first().attr('content')?.trim().toLowerCase() === 'article' &&
    $('meta[property="article:published_time" i]').length > 0 &&
    !isPlainCmsPage($, url) &&
    showsOneArticle($, url)
  ) {
    return true;
  }
  return isEntryOfSection(url) && !isListInSection($, url);
}

/** Whether the last part of an address names a section of posts, in which each has a page of its own: `/blog`, `/en/customer-stories` */
export function namesSectionOfPosts(url: string): boolean {
  try {
    const last = segmentsOf(url).at(-1) ?? '';
    return POSTS.test(last) || NEWS_SECTION.test(last) || STORIES.test(last);
  } catch {
    return false;
  }
}

/** Folders that hold a site's posts */
const POSTS = /^(?:blog|news|articles|posts)$/i;

const STORIES = /^(?:(?:customer|success|user|client)-)?stories$|^case-stud(?:y|ies)$/i;

/** Whether an address is one under `/blog/` or `/news/` that names no list. `/docs/contribute/blog/` documents a blog */
export function isEntryOfSection(url: string): boolean {
  try {
    const segments = segmentsOf(url);
    const section = segments.findIndex((segment) => POSTS.test(segment));
    if (section === -1 || segments.slice(0, section).some((segment) => DOCUMENTATION.test(segment))) return false;
    const rest = segments.slice(section + 1);
    return rest.length > 0 && !LISTING_IN_SECTION.test(rest[0]) && !rest.some((segment) => LISTING_SEGMENT.test(segment));
  } catch {
    return false;
  }
}

/**
 * Whether a page under `/blog/` is a category's list although its address does
 * not say so (`/blog/cloud`): it states a list's type, links its own further
 * pages, or is mostly links with no sentence of its own.
 */
export function isListInSection($: CheerioAPI, url: string): boolean {
  const types = topTypes($);
  if ([...LIST_PAGE_TYPES].some((type) => types.has(type)) || linksItsOwnPages($, url)) return true;
  const { links, share } = linkShare($);
  return links >= FEW_LINKS && share >= TEASER_SHARE && proseBeside($, new Set()) === 0;
}

/** Whether the page links `?page=2` or `/page/2` of itself, as a list in parts does */
function linksItsOwnPages($: CheerioAPI, url: string): boolean {
  const bare = (path: string): string => path.replace(/(?:\/page\/\d+)?\/*$/, '');
  const own = new URL(url);
  return $('a[href*="page"]')
    .toArray()
    .some((el) => {
      const href = $(el).attr('href') ?? '';
      if (!URL.canParse(href, url)) return false;
      const target = new URL(href, url);
      if (target.host !== own.host || bare(target.pathname) !== bare(own.pathname)) return false;
      return /^\d+$/.test(target.searchParams.get('page') ?? '') || /\/page\/\d+\/?$/.test(target.pathname);
    });
}

/** The nodes a page's JSON-LD states at the top, inside `@graph` too, not those nested in them */
export function topTypes($: CheerioAPI): Set<string> {
  const types = new Set<string>();
  for (const script of extractJsonLdScripts($)) {
    const top = Array.isArray(script) ? script : [script];
    for (const node of top.flatMap((n) => [n, ...[(n as Record<string, unknown> | null)?.['@graph'] ?? []].flat()])) {
      const type = (node as Record<string, unknown> | null)?.['@type'];
      for (const t of Array.isArray(type) ? type : [type]) if (typeof t === 'string') types.add(t);
    }
  }
  return types;
}

/**
 * Whether the page's `ItemList` is the page itself: it has this address, and
 * most of its entries are other pages of the site. A "ten best" article lists
 * parts of itself or other sites.
 */
export function statesOwnList($: CheerioAPI, url: string): boolean {
  if (!URL.canParse(url)) return false;
  const page = new URL(url);
  const at = (value: unknown): URL | null => (typeof value === 'string' && URL.canParse(value, url) ? new URL(value, url) : null);
  const isHere = (target: URL | null): boolean => target !== null && target.host === page.host && target.pathname === page.pathname;
  return extractJsonLdScripts($).flatMap((script) => [script].flat()).some((node) => {
    const list = node as Record<string, unknown> | null;
    if (list?.['@type'] !== 'ItemList' || !isHere(at(list['url']))) return false;
    const entries = [list['itemListElement'] ?? []].flat() as Array<Record<string, unknown> | null>;
    const others = entries.filter((entry) => {
      const target = at(entry?.['url'] ?? (entry?.['item'] as Record<string, unknown> | undefined)?.['url']);
      return target !== null && target.host === page.host && !isHere(target);
    });
    return entries.length > 0 && others.length > entries.length / 2;
  });
}

const LIST_TYPES = ['ItemList', 'CollectionPage', 'SearchResultsPage'];
/** This many headings that are links to pages of the site make a page of teasers */
const MANY_TEASERS = 8;
/** A landing page ends in a row of teasers too; on a list they are most of the headings */
const TEASER_SHARE = 0.5;
/** Words of its own sentences from which a page with teasers is more than its teasers */
const OWN_PROSE = 150;
const FEW_LINKS = 5;

/**
 * Whether a page's content is a list of other pages or products, by its address,
 * its own JSON-LD, or its make: mostly links, or many linked headings. Its
 * words are the names and first lines of what it lists.
 *
 * A page with as many teasers and a text of its own is no list, unless
 * `withOwnText` asks for it: a rule that can tell the two apart reads the text.
 */
export function listsOtherPages($: CheerioAPI, url: string, withOwnText = false): boolean {
  if (isLinkIndex($)) return true;
  // `/author/jane-austen` may be her biography, which links to next to nothing
  if (isListingUrl(url)) return linkShare($).links >= FEW_LINKS;
  // An article ends in the teasers of others
  if (isArticlePage($, url)) return false;
  const types = topTypes($);
  if (LIST_TYPES.some((type) => types.has(type)) && ![...ARTICLE, ...PRODUCT].some((type) => types.has(type))) return true;
  const { paths, cards } = teasersOf($, url);
  const headings = $('h2, h3, h4').filter((_, el) => inMainContent($, el)).length;
  return paths.size >= MANY_TEASERS && paths.size >= headings * TEASER_SHARE && (withOwnText || proseBeside($, cards) < OWN_PROSE);
}

/** The headings that are links to other pages of the site, by address, and the card around each */
function teasersOf($: CheerioAPI, url: string): { paths: Set<string>; cards: Set<Element> } {
  const paths = new Set<string>();
  const cards = new Set<Element>();
  $('h2 a[href], h3 a[href], h4 a[href], a[href] h2, a[href] h3, a[href] h4').each((_, el) => {
    if (!inMainContent($, el)) return;
    try {
      const target = new URL($(el).closest('a').attr('href') ?? '', url);
      if (target.host !== new URL(url).host || target.pathname === new URL(url).pathname) return;
      paths.add(target.pathname);
    } catch {
      // An address that does not parse leads nowhere
      return;
    }
    // A card is the widest box around the teaser that holds no other heading
    let card = $(el);
    while (card.parent().length > 0 && !card.parent().is('body, main') && card.parent().find('h1, h2, h3, h4').length <= 1) card = card.parent();
    cards.add(card[0] as Element);
    // Teasers in one flat list have no box: the paragraphs right after the heading are the teaser's
    for (const line of card.nextUntil(':not(p)').toArray()) cards.add(line);
  });
  return { paths, cards };
}

const FEW_TEASERS = 3;

/** The cards of other pages on this one: their text is those pages' titles and first lines. None where one or two stand alone */
export function teaserCards($: CheerioAPI, url: string): ReadonlySet<Element> {
  const { paths, cards } = teasersOf($, url);
  return paths.size >= FEW_TEASERS ? cards : new Set();
}

/**
 * Words written as sentences outside the teaser cards. A customer story or a
 * landing page may link more headings than it has of its own, and still says
 * something itself.
 */
function proseBeside($: CheerioAPI, cards: ReadonlySet<Element>): number {
  return $('p')
    .toArray()
    .filter((el) => inMainContent($, el) && $(el).closest('a').length === 0 && ![el, ...$(el).parents().toArray()].some((box) => cards.has(box as Element)))
    .map((el) => $(el).text().replace(/\s+/g, ' ').trim())
    .filter((text) => /[.!?]["'”’)]*$/.test(text))
    .reduce((total, text) => total + text.split(' ').length, 0);
}

/** Sections that explain a product to those who use it: nobody asks who wrote them */
const HELP_SECTION = /^(?:help|support|help-?cent(?:er|re)|knowledge-?base|yardim|destek|hilfe|ayuda|aide)$/i;

/** A section of news in the languages {@link HELP_SECTION} knows. Only for telling a post from a help page: `POSTS` also says what an article is */
const NEWS_SECTION = /^(?:haber|haberler|duyurular|aktuelles|nachrichten|noticias|actualit[eé]s)$/i;

/**
 * Whether an address is one of a help center: `support.example.com/x`,
 * `/help/articles/x`. The last part names the page itself: `/help` may be anything.
 * A post is none, in a blog's folder on support or in the news of a help center.
 */
export function isHelpUrl(url: string): boolean {
  try {
    const { hostname } = new URL(url);
    const onHelpHost = registrableDomain(hostname) !== hostname && HELP_SECTION.test(hostname.split('.')[0]);
    const folders = segmentsOf(url).slice(0, -1);
    const help = onHelpHost ? -1 : folders.findIndex((folder) => HELP_SECTION.test(folder));
    if (!onHelpHost && help === -1) return false;
    // The articles of a help center are what it is made of
    return !folders.some((folder, i) => (POSTS.test(folder) || NEWS_SECTION.test(folder)) && !(i > help && /^articles$/i.test(folder)));
  } catch {
    return false;
  }
}

/** Sections that hold articles beside courses, tools and downloads */
const GUIDE_SECTION = /^(?:guides?|learn|resources|insights)$/i;

/** The "Edit this page" link of documentation kept in a repository */
const EDIT_LINK = 'a[href*="github.com/"][href*="/edit/"], a[href*="gitlab.com/"][href*="/edit/"]';

/** Whether an address names a legal text, a price list, a donation form, a calendar, a profile or a tool, by the first or last word of one of its parts */
export function namesNoArticle(url: string): boolean {
  try {
    const segments = segmentsOf(url);
    return segments.some((segment) => NAMES_NO_ARTICLE.test(segment)) || CALENDAR.test(segments.at(-1) ?? '') || PROFILES.test(segments.at(-2) ?? '');
  } catch {
    return false;
  }
}

/** A list of dates, and a page on a person: each has an H1, a date or a name beside it, as an article has */
const CALENDAR = /^(?:(?:event-?)?calendar|events?|agenda|takvim|etkinlik-takvimi)$/i;
const PROFILES = /^(?:profiles?|people|persons?|contributors?)$/i;

/** An address that names a legal text, a price list, a donation form or a tool, by its first or last word */
const NAMES_NO_ARTICLE =
  /^(?:datenschutz(?:erkl(?:ä|ae)rung)?|politique-de-confidentialit(?:é|e)|mentions-l(?:é|e)gales|pol(?:í|i)tica-de-privacida(?:d|de)|aviso-legal|informativa-(?:sulla-)?privacy|note-legali|privacy(?:beleid|verklaring)|gizlilik-politika(?:sı|si)|kullan(?:ı|i)m-ko(?:ş|s)ullar(?:ı|i))$|^(?:terms|privacy|legal|cookies?|gdpr|dpa|imprint|impressum|pricing|careers?)(?:-|$)|^(?:(?:end-user-)?licen[cs]e(?:-agreement)?|eula|donat(?:e|ions?))$|(?:^|-)(?:policy|policies|terms|agreement|pricing|handbook|calculators?|generators?|checkers?|converters?|tools?|templates?|demo)$/i;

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
 * Legal texts, prices, tools, short page names (`/about`, `/alternatives`),
 * developer documentation and the homepage are left out however much they say,
 * and so is a page whose own markup calls it a plain WebPage, a Product or a
 * Service: length alone does not overrule it. A translation gets the answer of the page it translates.
 */
export function readsAsArticle($: CheerioAPI, url: string): boolean {
  return isArticlePage($, url) || hasTheMakeOfAnArticle($, url);
}

/** A post's address says what it is about; one or two words name a section */
export const namesSection = (slug: string): boolean => slug.split(/[-_]+/).length < 3 && /^[\x00-\x7f]*$/.test(slug);

/** The part of {@link readsAsArticle} that goes by text and address alone */
function hasTheMakeOfAnArticle($: CheerioAPI, url: string): boolean {
  let segments: string[];
  let translated: string[][];
  try {
    [segments, ...translated] = addressesOf($, url).map(segmentsOf);
  } catch {
    return false;
  }
  if (segments.length === 0 || isHomepageUrl(url, $) || isDocumentationUrl(url) || $('h1').length !== 1) return false;
  if ([segments, ...translated].flat().some((segment) => LISTING_SEGMENT.test(segment) || NAMES_NO_ARTICLE.test(segment))) return false;
  if ($(TOOL_FIELDS).toArray().some((el) => $(el).closest(`${CHROME}, [id*="comment" i], [class*="comment" i]`).length === 0)) return false;

  const section = segments.findIndex((segment) => GUIDE_SECTION.test(segment));
  // The guide of a software project is its documentation, whatever the section is called
  if (section !== -1 && section < segments.length - 1) return runningWords($) >= 150 && $(EDIT_LINK).length === 0;

  if ([segments, ...translated].some((parts) => parts.slice(0, -1).some((segment) => HELP_SECTION.test(segment)))) return false;

  const types = topTypes($);
  if (types.has('WebPage') || types.has('Product') || types.has('Service') || statesOwnList($, url)) return false;
  if ([segments, ...translated].some((parts) => namesSection(parts[parts.length - 1] ?? ''))) return false;
  return $('h2').length >= 3 && $('details, [aria-expanded]').length < MANY_FOLDS && runningWords($) >= 700;
}

const LANGUAGES = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
const REGIONS = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });

const isLanguage = (code: string): boolean => LANGUAGES.of(code) !== undefined;
const isRegion = (code: string): boolean => REGIONS.of(code.toUpperCase()) !== undefined;

/** Whether the page says it is written for a country: in its `lang` ("en-GB"), or as an hreflang version of its address */
function saysItIsFor($: CheerioAPI, url: string, region: string): boolean {
  const forRegion = new RegExp(`[-_]${region}$`, 'i');
  if (forRegion.test($('html').attr('lang')?.trim() ?? '')) return true;
  const path = (address: string): string => new URL(address).pathname.replace(/\/$/, '');
  return $('link[rel~="alternate" i][hreflang]')
    .toArray()
    .some((el) => {
      const href = $(el).attr('href') ?? '';
      return forRegion.test($(el).attr('hreflang')?.trim() ?? '') && URL.canParse(href, url) && path(new URL(href, url).href) === path(url);
    });
}

/**
 * `/`, or the front page of one language or country: `/de`, `/pt-br/`, and
 * `/gb/en/` with the country first. `/js/` is a page, not a language; `/en/ai/`
 * is one too, though `ai` is Anguilla. The results of a search (`/?s=words`)
 * are no homepage.
 *
 * @param $ - The page, where the caller has it: `/ai` is then a country's
 *   front page only when the page says so
 */
export function isHomepageUrl(url: string, $?: CheerioAPI): boolean {
  try {
    const { pathname, searchParams } = new URL(url);
    if (['s', 'q', 'search'].some((name) => searchParams.get(name))) return false;
    if (pathname === '/') return true;
    const one = pathname.match(/^\/([a-z]{2})(?:[-_][a-z]{2,4})?\/?$/i);
    if (one) return isLanguage(one[1]) || (isRegion(one[1]) && (!$ || saysItIsFor($, url, one[1])));
    const two = pathname.match(/^\/([a-z]{2})\/([a-z]{2})\/?$/i);
    return two !== null && isRegion(two[1]) && isLanguage(two[2]);
  } catch {
    return false;
  }
}
