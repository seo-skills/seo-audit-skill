import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isNoindex } from '../../pages/indexability.js';
import { isArticlePage } from '../content/page-kind.js';
import { extractJsonLdScripts, extractTypedItems } from './utils.js';

const ID = 'schema-article-missing';

/** Article and every schema.org type under it that a blog or news page uses */
const ARTICLE_TYPE = /(?:^|[/:])(?:\w*Article|\w*BlogPosting|Report|Review)$/;

/** An entry of a customer story, case study or guide section is an article too, though it needs no byline */
const STORY_PATH = /\/(?:[a-z]+-)?(?:stories|case-studies|guides)\/[^/]+\/?$/i;

/**
 * Rule: article without Article markup (advisory)
 *
 * Google reads the headline, the author and the dates of a post from Article
 * markup, and requires none of it. The page is taken for an article when its
 * URL is an entry of a blog, news, customer story or guide section, or when it states a publication
 * time in its Open Graph tags; schema-article checks the markup itself.
 */
export const structuredDataArticleMissingRule = defineRule({
  id: ID,
  name: 'Article Without Article Schema',
  description: 'Reports a blog post, news article, customer story or guide that carries no Article, NewsArticle or BlogPosting markup',
  category: 'schema',
  weight: 4,
  advisory: true,
  run: (context: AuditContext) => {
    const { $ } = context;
    const url = finalUrlOf(context);
    if (!(isArticlePage($, url) || STORY_PATH.test(new URL(url).pathname)) || isNoindex(context)) {
      return notMeasured(ID, 'Not an article that search engines may show', undefined, 'not-applicable');
    }

    const types = extractJsonLdScripts($)
      .flatMap((script) => extractTypedItems(script))
      .map((item) => item.type);
    $('[itemtype], [typeof]').each((_, el) => {
      types.push(...`${$(el).attr('itemtype') ?? ''} ${$(el).attr('typeof') ?? ''}`.split(/\s+/).filter(Boolean));
    });
    const article = types.find((type) => ARTICLE_TYPE.test(type));
    if (article) return pass(ID, `The article has ${article.replace(/^.*[/:]/, '')} markup`, { type: article });

    return warn(ID, 'The page is an article and has no Article markup', {
      types: [...new Set(types)].slice(0, 10),
      recommendation: 'Add BlogPosting, NewsArticle or Article JSON-LD with headline, author, datePublished, dateModified and image.',
    });
  },
});
