import { isArticlePage, isHomepageUrl } from './page-kind.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { extractMainContent, mainContentWithout, countWords, inMainContent, isLinkIndex } from './utils/text-extractor.js';
import { counted } from '../count.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';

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

interface ContentLink {
  isInternal: boolean;
  isCard: boolean;
}

/** http(s) links outside the elements extractMainContent drops, to other pages: "Back to top" is not one */
function contentLinks({ $, isInternalHost }: AuditContext, pageUrl: string, baseUrl: string): ContentLink[] {
  const host = new URL(pageUrl).host;
  const found: ContentLink[] = [];
  $('body a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    if (href.startsWith('#') || !inMainContent($, el) || $(el).closest('pre').length > 0) return;
    // The header of an article holds its share buttons and its category beside the first lines
    if ($(el).closest('header').length > 0 && $(el).closest('p').length === 0) return;
    try {
      const target = new URL(href, baseUrl);
      if (target.protocol !== 'http:' && target.protocol !== 'https:') return;
      found.push({ isInternal: target.host === host || isInternalHost?.(target.host) === true, isCard: $(el).find(CARD).length > 0 });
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
    // Code and program output in a <pre> is no place for a link, so its words
    // do not ask for one: a log of 115,000 words made an article with 19 links
    // look like one with none
    const proseWords = $('pre').length > 0 ? countWords(mainContentWithout($, 'pre')) : wordCount;
    const codeWords = wordCount - proseWords;

    // Skip check for very short content
    if (proseWords < MIN_WORDS_FOR_CHECK) {
      return pass(
        'content-article-links',
        `Content too short for link density check (${proseWords} words)`,
        {
          wordCount,
          ...(codeWords > 0 && { codeWords }),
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
    const externalLinks = totalLinks - internalLinks;

    // Calculate density (links per 100 words)
    const linksPer100Words = (totalLinks / proseWords) * 100;

    // The cards under an article ("read next") are the template's; its writer
    // is asked only about the links in the text
    const cardLinks = links.filter((l) => l.isCard).length;
    const textLinksPer100Words = ((totalLinks - cardLinks) / proseWords) * 100;

    const details = {
      wordCount,
      ...(codeWords > 0 && { codeWords }),
      totalLinks,
      internalLinks,
      externalLinks,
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
    if (!isArticlePage($, pageUrl) || isHomepageUrl(pageUrl) || isLinkIndex($)) {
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
      return warn(
        'content-article-links',
        `Link density too high: ${parseFloat(textLinksPer100Words.toFixed(2))} links per 100 words (maximum ${MAX_LINKS_PER_100_WORDS})`,
        {
          ...details,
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
