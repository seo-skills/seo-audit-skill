import { isArticlePage, isHomepageUrl } from './page-kind.js';
import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { extractMainContent, mainContentWithout, countWords, inMainContent, isLinkIndex, writtenText } from './utils/text-extractor.js';
import { nodesAbove } from './utils/nesting.js';
import { SHARES } from '../share-links.js';
import { counted } from '../count.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { registrableDomain } from '../../crawler/scope.js';

/**
 * Thresholds for link density (links per 100 words)
 */
const MIN_LINKS_PER_100_WORDS = 0.5; // Too sparse
const MAX_LINKS_PER_100_WORDS = 5; // Too dense
const MIN_WORDS_FOR_CHECK = 100; // Skip check for very short content

/**
 * Rule: Check article link density
 *
 * Longer articles should link to more related pages, inside and outside the site.
 * Too few links = missed opportunities for internal linking and citations.
 * Too many links = potential link spam or poor user experience.
 */
/** A link that holds a heading, a picture or a box is the card of another page, not a link in the text */
const CARD = 'h1, h2, h3, h4, h5, h6, img, picture, div, article';

/** What readers wrote under the article */
const COMMENTS = '.comment-list, .commentlist, .comments-area, #comments';

/** A paragraph or list item of this many words is running text, a shorter one a label or a menu entry */
const PROSE_WORDS = 15;

/** The paragraphs and list items of the article's own text */
function proseBlocks($: CheerioAPI): Element[] {
  const holdsBlocks = nodesAbove($, 'p, li');
  return ($('p, li').toArray() as Element[]).filter(
    (el) => !holdsBlocks.has(el) && inMainContent($, el) && $(el).closest(`pre, ${COMMENTS}`).length === 0 && countWords(writtenText($, el)) >= PROSE_WORDS
  );
}

interface ContentLink {
  el: Element;
  isInternal: boolean;
  /** On another host of the page's own domain, such as `app.example.com` */
  isOwnDomain: boolean;
  isCard: boolean;
}

/** http(s) links outside the elements extractMainContent drops, to other pages: "Back to top" is not one */
function contentLinks({ $, isInternalHost }: AuditContext, pageUrl: string, baseUrl: string): ContentLink[] {
  const { host, hostname } = new URL(pageUrl);
  const domain = registrableDomain(hostname);
  const found: ContentLink[] = [];
  $('body a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    if (href.startsWith('#') || !inMainContent($, el) || $(el).closest(`pre, ${COMMENTS}`).length > 0) return;
    // The header of an article holds its share buttons and its category beside the first lines
    if ($(el).closest('header').length > 0 && $(el).closest('p').length === 0) return;
    try {
      const target = new URL(href, baseUrl);
      if (target.protocol !== 'http:' && target.protocol !== 'https:') return;
      // A share button leads to no page about the subject
      if (target.host !== host && SHARES.test(target.href)) return;
      const isInternal = target.host === host || isInternalHost?.(target.host) === true;
      const isOwnDomain = !isInternal && domain !== null && registrableDomain(target.hostname) === domain;
      found.push({ el, isInternal, isOwnDomain, isCard: $(el).find(CARD).length > 0 });
    } catch {
      // Malformed href: not a link a reader can follow
    }
  });
  return found;
}

export const articleLinksRule = defineRule({
  id: 'content-article-links',
  name: 'Article Link Density',
  description:
    'Checks that an article links to enough related pages, internal and external, for its length',
  category: 'content',
  weight: 4,
  run: async (context: AuditContext) => {
    const { $ } = context;

    // Extract main content and count words
    const wordCount = countWords(extractMainContent($));
    const commentWords = $(COMMENTS).length > 0 ? wordCount - countWords(mainContentWithout($, COMMENTS)) : 0;
    // Code and program output in a <pre> is no place for a link, so its words
    // do not ask for one: a log of 115,000 words made an article with 19 links
    // look like one with none. The article's writer did not write its comments
    const proseWords = $('pre').length > 0 || commentWords > 0 ? countWords(mainContentWithout($, `pre, ${COMMENTS}`)) : wordCount;
    const codeWords = wordCount - commentWords - proseWords;

    // A short post without a `<main>`: the text around it was measured with it
    const articles = $('main, [role="main"]').length === 0 ? $('article') : $();
    const articleWords = articles.length === 1 ? countWords(writtenText($, articles.get(0)!)) : undefined;

    // Skip check for very short content
    if (articleWords !== undefined && articleWords > 0 && articleWords < MIN_WORDS_FOR_CHECK && isArticlePage($, finalUrlOf(context))) {
      return pass('content-article-links', `Content too short for link density check (${articleWords} words in the article)`, {
        wordCount: articleWords,
        skipped: true,
        reason: `Minimum ${MIN_WORDS_FOR_CHECK} words required for meaningful link density analysis`,
      });
    }
    if (proseWords < MIN_WORDS_FOR_CHECK) {
      return pass(
        'content-article-links',
        `Content too short for link density check (${proseWords} words)`,
        {
          wordCount,
          ...(codeWords > 0 && { codeWords }),
          ...(commentWords > 0 && { commentWords }),
          linkCount: contentLinks(context, finalUrlOf(context), baseUrlOf(context)).length,
          skipped: true,
          reason: `Minimum ${MIN_WORDS_FOR_CHECK} words required for meaningful link density analysis`,
        }
      );
    }

    // Count links in the same scope as the words: dividing every link on the
    // page (navigation, sidebar, footer) by main-content words reported 41.64
    // per 100 on developer.mozilla.org, where the content has 5.99.
    const links = contentLinks(context, finalUrlOf(context), baseUrlOf(context));
    const totalLinks = links.length;
    const internalLinks = links.filter((l) => l.isInternal).length;
    const ownSubdomainLinks = links.filter((l) => l.isOwnDomain).length;
    const externalLinks = totalLinks - internalLinks - ownSubdomainLinks;

    // Calculate density (links per 100 words)
    const linksPer100Words = (totalLinks / proseWords) * 100;

    // The cards under an article ("read next") are the template's; its writer
    // is asked only about the links in the text
    const cardLinks = links.filter((l) => l.isCard).length;
    const textLinksPer100Words = ((totalLinks - cardLinks) / proseWords) * 100;

    const details = {
      wordCount,
      ...(codeWords > 0 && { codeWords }),
      ...(commentWords > 0 && { commentWords }),
      totalLinks,
      internalLinks,
      externalLinks,
      ...(ownSubdomainLinks > 0 && { ownSubdomainLinks }),
      linksPer100Words: parseFloat(linksPer100Words.toFixed(2)),
      ...(cardLinks > 0 && { cardLinks, textLinksPer100Words: parseFloat(textLinksPer100Words.toFixed(2)) }),
      thresholds: {
        min: MIN_LINKS_PER_100_WORDS,
        max: MAX_LINKS_PER_100_WORDS,
      },
    };

    // Every page's density is recorded; only an article's is judged
    // An SEO plugin marks a homepage and an index of guides Article too
    const pageUrl = finalUrlOf(context);
    if (!isArticlePage($, pageUrl) || isHomepageUrl(pageUrl, $) || isLinkIndex($)) {
      return pass('content-article-links', 'Nothing marks this page as an article, so its link density is not judged', { ...details, isArticle: false });
    }

    // Too few links
    if (details.linksPer100Words < MIN_LINKS_PER_100_WORDS) {
      const suggestedLinks = Math.ceil(
        (proseWords * MIN_LINKS_PER_100_WORDS) / 100
      );

      return warn(
        'content-article-links',
        `Link density too low: ${details.linksPer100Words} links per 100 words (minimum ${MIN_LINKS_PER_100_WORDS})`,
        {
          ...details,
          impact:
            'Sparse linking misses opportunities for internal SEO and external citations',
          recommendation: `Add more relevant links. For ${proseWords} words, aim for at least ${suggestedLinks} links. Include internal links to related content and external links to authoritative sources.`,
        }
      );
    }

    // Too many links
    if (textLinksPer100Words > MAX_LINKS_PER_100_WORDS) {
      // Share buttons, tags and a menu built of plain boxes are no links of the
      // text: its paragraphs decide, where the page has enough of them to tell
      const blocks = proseBlocks($);
      const paragraphWords = blocks.reduce((total, el) => total + countWords(writtenText($, el)), 0);
      const within = new Set<AnyNode>(blocks);
      const paragraphLinks = links.filter((l) => !l.isCard && [l.el, ...$(l.el).parents().toArray()].some((box) => within.has(box))).length;
      const measured = paragraphWords >= MIN_WORDS_FOR_CHECK;
      const density = parseFloat((measured ? (paragraphLinks / paragraphWords) * 100 : textLinksPer100Words).toFixed(2));
      const inParagraphs = measured && { paragraphWords, paragraphLinks };
      if (density <= MAX_LINKS_PER_100_WORDS) {
        return pass(
          'content-article-links',
          `Link density in the paragraphs is appropriate: ${density} links per 100 words, beside ${counted(totalLinks - paragraphLinks, 'link')} around them`,
          { ...details, ...inParagraphs }
        );
      }

      return warn(
        'content-article-links',
        `Link density too high: ${density} links per 100 words${measured ? ' in the paragraphs' : ''} (maximum ${MAX_LINKS_PER_100_WORDS})`,
        {
          ...details,
          ...inParagraphs,
          impact:
            'Excessive linking can appear spammy and dilute page authority',
          recommendation:
            'Remove less relevant links. Focus on quality over quantity - each link should provide clear value to users.',
        }
      );
    }

    return pass(
      'content-article-links',
      cardLinks > 0
        ? `Link density in the text is appropriate: ${parseFloat(textLinksPer100Words.toFixed(2))} links per 100 words, beside ${counted(cardLinks, 'linked card')}`
        : `Link density is appropriate: ${details.linksPer100Words} links per 100 words`,
      {
        ...details,
        recommendation:
          internalLinks === 0
            ? 'Consider adding internal links to related content'
            : externalLinks === 0
              ? 'Consider adding external links to authoritative sources'
              : 'Good mix of internal and external links',
      }
    );
  },
});
