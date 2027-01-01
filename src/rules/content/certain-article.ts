/**
 * Whether a page is an article for certain.
 *
 * Advice such as "name the author" is wrong on a page that is no article, and
 * an address, a date or a long text alone does not tell: a newsletter's sign-up
 * form stands under `/blog/`, and a webinar has a date and a page of text. The
 * rules that ask something of articles ask here, and say nothing where the
 * page does not. What a page shows to be exempt from something, or to be read
 * in a certain way, is the looser question of `isArticlePage`.
 */
import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { oncePerDocument } from '../../pages/page-document.js';
import { canNameAuthor } from '../eeat/page-elements.js';
import { dateBesideTitle } from '../eeat/title-date.js';
import { extractJsonLdScripts } from '../schema/utils.js';
import { addressesOf, goesWithH1, isDocumentationUrl, isEntryOfSection, isHelpUrl, isListInSection, isListingUrl, isPlainCmsPage, isShortShopifyPage, namesNoArticle, namesSection, namesSectionOfPosts, readsAsArticle, statesArticle, statesOwnList, topTypes } from './page-kind.js';
import { countWords, inMainContent, isLinkIndex } from './utils/text-extractor.js';

/** What a page may call itself that no article is, whatever type a plugin adds beside it */
const IS_NO_ARTICLE = ['CollectionPage', 'SearchResultsPage', 'AboutPage', 'ContactPage', 'ProfilePage', 'GovernmentService'];
/** The same where the page does not call itself an article too; a review of a product states both */
const IS_SOMETHING_ELSE = ['Product', 'ProductGroup', 'Service', 'SoftwareApplication', 'WebApplication', 'Event', 'JobPosting', 'Course', 'LocalBusiness', 'RealEstateListing', 'ItemList'];

/** Whether the page's own data names an article: a JSON-LD node that is not nested in another, or microdata around its H1 */
function saysItIs($: CheerioAPI): boolean {
  const inJsonLd = extractJsonLdScripts($)
    .flatMap((script) => [script].flat())
    .flatMap((node) => [node, ...[(node as Record<string, unknown> | null)?.['@graph'] ?? []].flat()])
    .some((node) => statesArticle([(node as Record<string, unknown> | null)?.['@type']].flat()));
  return inJsonLd || $('[itemtype]:not([itemprop])').toArray().some((el) => statesArticle(($(el).attr('itemtype') ?? '').split(/\s+/).map((type) => type.replace(/^.*[/#:]/, ''))) && $(el).find('h1').length > 0);
}

const says = ($: CheerioAPI, property: string): string => $(`meta[property="${property}" i], meta[name="${property}" i]`).first().attr('content')?.trim() ?? '';

const AUTHOR = '[rel~="author"], [itemprop~="author"], [class*="byline"], [class*="author"]';
const DATE = 'time, [itemprop="datePublished"], [class*="published"], [class*="post-date"], [class*="entry-date"], [class*="article-date"], [class~="date"]';

/** What only an article says of itself, with its date: "This article was published on 8 December" */
const SAYS_PUBLISHED = new RegExp(
  [
    /(?<!\p{L})this\s+(?:article|(?:blog\s*)?post|story|news\s+(?:item|story))\s+(?:was|has\s+been)\s+(?:(?:first|originally|last)\s+)?(?:published|updated|posted)/u,
    /(?<!\p{L})bu\s+(?:makale|yazı|haber)(?!\p{L}).{0,40}yay[ıi](?:n|m)lan(?:dı|mıştır)/u,
    /(?<!\p{L})dieser\s+(?:artikel|beitrag)\s+(?:wurde|ist|erschien).{0,40}(?:veröffentlicht|erschienen|aktualisiert|am)(?!\p{L})/u,
    /(?<!\p{L})cet\s+article\s+a\s+été\s+(?:publié|mis\s+à\s+jour)/u,
    /(?<!\p{L})este\s+art[íi](?:culo|go)\s+(?:fue|ha\s+sido|foi|se)\s+(?:public|actualiz|atualiz)/u,
    /(?<!\p{L})questo\s+articolo\s+è\s+stato\s+(?:pubblicato|aggiornato)/u,
    /(?<!\p{L})dit\s+artikel\s+(?:is|werd).{0,40}gepubliceerd/u,
  ].map((pattern) => pattern.source).join('|'),
  'iu'
);

/** Whether the page says in a sentence of its own when this article was published. The sentence has to hold the date */
function saysPublished($: CheerioAPI): boolean {
  return $('time').toArray().some((el) => {
    const line = $(el).parent();
    return inMainContent($, el) && line.closest('a, blockquote, li').length === 0 && countWords(line.text()) <= LINE_WORDS && SAYS_PUBLISHED.test(line.text().replace(/\s+/g, ' '));
  });
}

/** A date's own line, not a paragraph that tells when something was published */
const LINE_WORDS = 20;

/**
 * Whether the page is an index of links and no more. A template that repeats the
 * site's menu in the content makes one of a short post by the count; the
 * `<article>` that holds most of the text of all is still mostly text. The cards
 * of a list share it.
 */
function isOnlyLinks($: CheerioAPI): boolean {
  if (!isLinkIndex($)) return false;
  const boxes = $('article').toArray().filter((el) => $(el).parents('article').length === 0);
  const words = boxes.map((el) => countWords($(el).text()));
  const most = Math.max(0, ...words);
  if (most * 2 <= words.reduce((sum, count) => sum + count, 0)) return true;
  const linked = $(boxes[words.indexOf(most)]!).find('a[href]').toArray().reduce((sum, el) => sum + countWords($(el).text()), 0);
  return linked * 2 >= most;
}

/** What a Shopify shop has under a tag of its blog: a list */
const SHOPIFY_TAG = /\/blogs\/[^/]+\/tagged(?:\/|$)/i;
/** A post of a Shopify shop: `/blogs/news/spring`. `/blogs/news` is the list */
const SHOPIFY_POST = /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/blogs\/[^/]+\/[^/]+\/?$/i;

/** What stands between an H1 and the next heading, whatever boxes they are in: a box of date, author and contents has a heading of its own */
const underH1 = oncePerDocument(($: CheerioAPI): ReadonlySet<AnyNode> => {
  const found = new Set<AnyNode>();
  let under = false;
  for (const el of $('body *').toArray()) {
    if (/^h[1-4]$/.test(el.name)) under = el.name === 'h1';
    else if (under) found.add(el);
  }
  return found;
});

/**
 * Whether the page shows that it is an article, by more than one sign that do
 * not follow from each other. Two pairs are enough: both of Open Graph's
 * (`og:type`, the publication time), and a date or an author with the H1 on a page
 * inside a section of posts. Else it takes three, and one of them has to be a date or an
 * author, which the template of a landing page does not print:
 *
 * - `og:type` is "article", which plugins write on every page of a site;
 * - the publication time of Open Graph;
 * - an `<article>` around the H1, which some themes put around any page;
 * - a date with the H1; an author with the H1;
 * - an address inside a section of posts (`/blog/x`).
 *
 * A sentence that says when "this article" was published settles it alone.
 *
 * And the page has to read as an article too (`readsAsArticle`): a contact page
 * and a list of projects get all of these from a template.
 *
 * The page's schema.org markup is not read for it, so that a rule may ask
 * whether an article lacks it.
 */
export function showsArticle($: CheerioAPI, url: string): boolean {
  if (isNone($, url) || isDocumentationUrl(url) || isHelpUrl(url) || isOnlyLinks($) || !readsAsOne($, url)) return false;
  const types = topTypes($);
  if (IS_SOMETHING_ELSE.some((type) => types.has(type))) return false;
  const inSection = (isEntryOfSection(url) && !isListInSection($, url)) || isShopPost(url);
  // `/privacy-policy` and `/pricing`; a post may be called "best-writing-tools"
  if (!inSection && namesNoArticle(url)) return false;

  // A template may print the sentence on the pages of a section too: `/news/contacts`
  if (saysPublished($) && !namesNoArticle(url) && !namesSection(new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? '')) return true;

  const ofType = says($, 'og:type').toLowerCase() === 'article';
  const published = says($, 'article:published_time') !== '';
  const boxed = $('article').toArray().some((el) => $(el).find('h1').length > 0);
  // The template of a list may carry both on every page
  if (ofType && published) return boxed || $('article').length < 2;

  const withH1 = (selector: string, holds: (el: Element) => boolean): boolean =>
    ($(selector).toArray() as Element[]).some((el) => (goesWithH1($, el) || underH1($).has(el)) && inMainContent($, el) && holds(el));
  const named = says($, 'article:author') !== '' || withH1(AUTHOR, (el) => /\p{L}/u.test($(el).text()) && canNameAuthor($, el));
  const signs = [ofType, published, boxed, named, inSection].filter(Boolean).length;
  if (signs < 2 && !inSection) return false;
  const dated = withH1(DATE, (el) => /\d/.test(`${$(el).text()} ${$(el).attr('datetime') ?? ''}`)) || dateBesideTitle($) !== null;
  return (inSection && (dated || named)) || ((dated || named || published) && signs + (dated ? 1 : 0) >= 3);
}

/** An entry of a customer story, case study or guide section */
const STORY_PATH = /\/(?:[a-z]+-)?(?:stories|case-studies|guides)\/[^/]+\/?$/i;

const isShopPost = (url: string): boolean => URL.canParse(url) && SHOPIFY_POST.test(new URL(url).pathname);

const readsAsOne = ($: CheerioAPI, url: string): boolean => readsAsArticle($, url) || isShopPost(url) || addressesOf($, url).some((address) => STORY_PATH.test(new URL(address).pathname));

/** What settles that a page is no article whatever it says: a list, a page of the site's system that is no post */
function isNone($: CheerioAPI, url: string): boolean {
  // A translated list has the name of its section in another language
  if (addressesOf($, url).some((address) => isListingUrl(address) || namesSectionOfPosts(address) || SHOPIFY_TAG.test(new URL(address).pathname)) || statesOwnList($, url) || isPlainCmsPage($, url) || isShortShopifyPage($, url)) return true;
  const types = topTypes($);
  return IS_NO_ARTICLE.some((type) => types.has(type));
}

const known = oncePerDocument((): Map<string, boolean> => new Map());

/** Whether the page says that it is an article, or shows it by more than one sign. Five rules ask for it */
export function isCertainArticle($: CheerioAPI, url: string): boolean {
  const answers = known($);
  let answer = answers.get(url);
  if (answer === undefined) answers.set(url, (answer = (saysItIs($) && !isNone($, url) && readsAsOne($, url)) || showsArticle($, url)));
  return answer;
}
