import type { AuditContext } from '../../types.js';
import { countedUnder, defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isNoindex } from '../../pages/indexability.js';
import { whyNotInSearch } from '../../pages/shown-instead.js';
import { showsArticle } from '../content/certain-article.js';
import { addressesOf, isArticlePage, isDocumentationUrl } from '../content/page-kind.js';
import { extractJsonLdScripts, extractTypedItems } from './utils.js';

const ID = 'schema-article-missing';

/** Article and every schema.org type under it that a blog or news page uses */
const ARTICLE_TYPE = /(?:^|[/:])(?:\w*Article|\w*BlogPosting|Report|Review)$/;

/** The same in the text of a script that does not parse */
const WRITTEN_TYPE = /"@type"\s*:\s*(?:\[[^\]]*)?"(?:[^"]*[/:])?(\w*Article|\w*BlogPosting)"/;

/** The article type a JSON-LD script names whose JSON is broken, so that no reader gets at it */
function typeInBrokenScript($: AuditContext['$']): string | undefined {
  for (const el of $('script[type="application/ld+json"]').toArray()) {
    const text = $(el).html() ?? '';
    const type = WRITTEN_TYPE.exec(text)?.[1];
    if (!type) continue;
    try {
      JSON.parse(text);
    } catch {
      return type;
    }
  }
  return undefined;
}

/** An entry of a customer story, case study or guide section is an article too, though it needs no byline */
const STORY_PATH = /\/(?:[a-z]+-)?(?:stories|case-studies|guides)\/[^/]+\/?$/i;

/** Whether the page is such an entry. The guides of an API are its documentation, and a translated story is a story */
const isStory = ($: AuditContext['$'], url: string): boolean =>
  addressesOf($, url).some((address) => STORY_PATH.test(new URL(address).pathname) && !isDocumentationUrl(address));

/**
 * Rule: article without Article markup (advisory)
 *
 * Google reads the headline, the author and the dates of a post from Article
 * markup, and requires none of it. What the markup would say, the page has to
 * show in other ways, by more than one sign (`showsArticle`): an address under
 * `/blog/` alone is a newsletter's sign-up form too. A page of developer
 * documentation is none, and a recipe with Recipe markup needs no second type;
 * schema-article checks the markup itself.
 */
export const structuredDataArticleMissingRule = defineRule({
  id: ID,
  name: 'Article Without Article Schema',
  description: 'Reports an article, by its Open Graph type, its date and its author, that carries no Article, NewsArticle or BlogPosting markup',
  category: 'schema',
  weight: 4,
  advisory: true,
  run: (context: AuditContext) => {
    const { $ } = context;
    const url = finalUrlOf(context);
    if (!(isArticlePage($, url) || isStory($, url) || showsArticle($, url)) || isNoindex(context)) {
      return notMeasured(ID, 'Not an article that search engines may show', undefined, 'not-applicable');
    }

    const items = extractJsonLdScripts($).flatMap((script) => extractTypedItems(script));
    const types = items.map((item) => item.type);
    $('[itemtype], [typeof]').each((_, el) => {
      types.push(...`${$(el).attr('itemtype') ?? ''} ${$(el).attr('typeof') ?? ''}`.split(/\s+/).filter(Boolean));
    });
    const article = types.find((type) => ARTICLE_TYPE.test(type));
    if (article) return pass(ID, `The article has ${article.replace(/^.*[/:]/, '')} markup`, { type: article });

    const broken = typeInBrokenScript($);
    if (broken) return countedUnder(ID, 'schema-valid', `The article has ${broken} markup, and its JSON does not parse`, { type: broken });

    // Recipe markup has the author, the date and the image of the page, and a rich result of its own
    const isRecipe =
      items.some((item) => !item.within && item.type === 'Recipe') ||
      $('[itemtype]:not([itemprop])').toArray().some((el) => /schema\.org\/Recipe\b/i.test($(el).attr('itemtype') ?? ''));
    if (isRecipe) return notMeasured(ID, 'The page is a recipe and has Recipe markup, so it needs no Article markup', { type: 'Recipe' }, 'not-applicable');

    const hidden = whyNotInSearch(context);
    if (hidden) return notMeasured(ID, `No Article markup, and ${hidden}, so no search result shows this copy`, undefined, 'not-applicable');

    if (!showsArticle($, url)) {
      return notMeasured(ID, 'No Article markup, and nothing on the page says for certain that it is an article', undefined, 'not-applicable');
    }

    return warn(ID, 'The page shows a date or an author as an article does, and has no Article markup', {
      types: [...new Set(types)].slice(0, 10),
      recommendation: 'Add BlogPosting, NewsArticle or Article JSON-LD with headline, author, datePublished, dateModified and image.',
    });
  },
});
