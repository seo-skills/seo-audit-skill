import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { isArticlePage, isListingUrl } from '../content/page-kind.js';
import { isCertainArticle } from '../content/certain-article.js';
import { oncePerCrawl, pageOutcome } from '../../site/groups.js';
import { extractJsonLdScripts, extractTypedItems } from '../schema/utils.js';
import { missingLink, soughtPage } from './missing-link.js';
import type { AuditContext, RuleResult, SiteContext } from '../../types.js';
import { defineRule, notMeasured } from '../define-rule.js';
import { EDITORIAL_LINK_TEXT, everyLanguage } from '../local-phrases.js';
import { bodyTextWithout } from '../content/utils/text-extractor.js';
import { leadsToOwnSite } from './page-elements.js';

/**
 * Editorial policy page detection patterns
 */
const EDITORIAL_PATTERNS = {
  // Link text patterns (case insensitive)
  linkText: [
    /^editorial\s*(policy|guidelines|standards)$/i,
    /^content\s*(policy|guidelines|standards)$/i,
    /^(?:our\s+)?writing\s+(guidelines|standards)$/i,
    /^fact[-\s]?check(ing)?\s*(policy|process)?$/i,
    /^how\s+we\s+(write|review|research)/i,
    /^our\s+(editorial|content)\s+(process|standards)/i,
    /^review\s+(process|guidelines)$/i,
    /^ethics\s*(policy)?$/i,
    /^corrections?\s*(policy)?$/i,
    ...everyLanguage(EDITORIAL_LINK_TEXT),
  ],
  // URL path patterns
  urlPaths: [
    /\/editorial[-_]?(policy|guidelines|standards)/i,
    /\/content[-_]?(policy|guidelines)/i,
    /\/writing[-_]?(guidelines|standards)/i,
    /\/fact[-_]?check/i,
    /\/how[-_]?we[-_]?(write|review|work)/i,
    /\/review[-_]?(process|guidelines)/i,
    /\/ethics/i,
    /\/corrections/i,
    /\/about\/editorial/i,
  ],
};

/** Names a policy has on the site's own pages; on another site's they are that company's rules for its users */
const OWN_POLICY = {
  text: /^(?:our\s+)?(?:(?:publishing|publication)\s+(?:policy|guidelines|standards|principles)|editorial\s+(?:process|principles))$/i,
  path: /\/(?:(?:publishing|publication)[-_]?(?:policy|guidelines|standards|principles)|editorial[-_]?(?:process|principles))(?:[/?#.]|$)/i,
};

/**
 * Editorial signals in page content
 */
const EDITORIAL_SIGNALS = {
  factCheck: [
    /fact[-\s]?check(ed|ing)?/i,
    /verified\s+by/i,
    /reviewed\s+by/i,
    /medically\s+reviewed/i,
    /expert\s+reviewed/i,
  ],
  corrections: [
    // "Error correction: high" is a setting of a QR code. "Last update:" is a
    // date, which `eeat-content-dates` reads
    /(?<!\berror[\s-])correction\s*:/i,
    /editor'?s?\s+note/i,
    /this\s+(article|post)\s+(has\s+been\s+)?(updated|corrected)/i,
  ],
  process: [
    /our\s+editorial\s+(team|staff|board)/i,
    /editorial\s+review\s+process/i,
    /independently\s+researched/i,
    /our\s+research\s+(process|methodology)/i,
  ],
};

/** Sections of a site that explain its product. Their pages may be marked up as articles; no reader asks who edits them */
const PRODUCT_SECTION = /^(?:integrations?|help(?:-cent(?:er|re))?|support|docs|documentation|features?|products?|solutions)$/i;

/** Folders of what a company announces about itself. It has no editors to answer for it */
const ANNOUNCES =
  /^(?:(?:press|media|news|corporate|stock-exchange|investor)-releases?|pressemitteilung(?:en)?|communiques?-de-presse|comunicados?(?:-de-(?:prensa|imprensa))?|comunicati-stampa|persberichten|pressmeddelanden|basin-bulten(?:i|leri))$/i;

/** Whether a page stands in such a folder: `/media/press-releases/new-plant` */
export function isAnnouncement(url: string): boolean {
  try {
    return new URL(url).pathname.split('/').filter(Boolean).slice(0, -1).some((folder) => ANNOUNCES.test(folder));
  } catch {
    return false;
  }
}

/** What a publisher of news calls itself */
const PUBLISHER_TYPE = /^(?:NewsMediaOrganization|Newspaper|Periodical|Magazine)$/;
/** What the pages of a publication are: its stories, or the blog the whole site is */
const PUBLISHED_TYPE = /^(?:\w*NewsArticle|BlogPosting|LiveBlogPosting|Blog)$/;

/** Whether more than half of the crawled pages are stories by their own data, or one names the site a news organization */
const isPublicationByCrawl = oncePerCrawl((site: SiteContext): boolean => {
  let pages = 0;
  let stories = 0;
  for (const info of site.pages?.values() ?? []) {
    if (pageOutcome(info) !== 'ok' || info.notHtml) continue;
    const types = (info.schemaTypes ?? '').split(', ');
    if (types.some((type) => PUBLISHER_TYPE.test(type))) return true;
    pages++;
    if (types.some((type) => PUBLISHED_TYPE.test(type))) stories++;
  }
  return stories > pages / 2;
});

/** Whether the site says that it is a publication. A shop's or a company's blog is a part of it that says so of itself alone */
function isPublication(context: AuditContext): boolean {
  const types = extractJsonLdScripts(context.$).flatMap((script) => extractTypedItems(script)).map(({ type }) => type);
  if (types.some((type) => PUBLISHER_TYPE.test(type))) return true;
  return context.site?.pages !== undefined && isPublicationByCrawl(context.site);
}

const EDITORIAL = soughtPage({
  what: 'editorial policy',
  named: (text, href) => !isListingUrl(href) && (EDITORIAL_PATTERNS.linkText.some((pattern) => pattern.test(text)) || EDITORIAL_PATTERNS.urlPaths.some((pattern) => pattern.test(href))),
  near: /(?<!\p{L})(?:editorial\s+(?:policy|policies|guidelines?|standards?|principles|process|team|board|independence|values)|editorial\s+code|ethics|code\s+of\s+(?:ethics|practice)|corrections?(?:\s+polic(?:y|ies))?$|masthead|redaktion\p{L}*|redactie\p{L}*|(?:charte|politique|ligne)\s+editoriale|(?:politica|normas|linea)\s+editoriale?\p{L}*|yay[ıi]n\s+(?:[ıi]lke\p{L}*|pol[ıi]t[ıi]ka\p{L}*|kurul\p{L}*)|et[ıi]k\s+(?:[ıi]lke\p{L}*|kural\p{L}*|kod\p{L}*)|kunye\p{L}*|editoryal\s+\p{L}+)(?!\p{L})/iu,
});

const absolute = (href: string, base: string): string => {
  try {
    return new URL(href, base).href;
  } catch {
    return href;
  }
};

/** Whether the first folder of a URL, after any language code, is a product section */
function isInProductSection(url: string): boolean {
  try {
    const [first = '', second = ''] = new URL(url).pathname.split('/').filter(Boolean);
    return PRODUCT_SECTION.test(/^[a-z]{2}(?:[-_][a-z]{2,4})?$/i.test(first) ? second : first);
  } catch {
    return false;
  }
}

/**
 * Looks for a published editorial policy or content guidelines page
 *
 * Editorial policies demonstrate commitment to content quality
 * and fact-checking, which are important E-E-A-T signals,
 * especially for news and YMYL content. Asked only of the articles of a site
 * that says it is a publication (`isPublication`).
 */
export const editorialPolicyRule = defineRule({
  id: 'eeat-editorial-policy',
  name: 'Editorial Policy',
  description: 'Looks for a published editorial policy or content guidelines page',
  category: 'eeat',
  weight: 4,

  run(context: AuditContext): RuleResult {
    const { $ } = context;
    const foundLinks: Array<{ href: string; text: string }> = [];
    // Only an article has editorial standards to point to; a class name with
    // "blog" or "article" in it is on most marketing pages
    const url = finalUrlOf(context);
    const isArticle = isCertainArticle($, url) && !isInProductSection(url) && !isAnnouncement(url);
    // Looser than what is asked of a page: whether the word "Ethics" beside it is an editor's
    const isContentSite = isArticlePage($, url) && !isInProductSection(url) && !isAnnouncement(url);
    const foundSignals: string[] = [];

    // Check for editorial policy links
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const text = $(el).text().trim();

      // `/category/ethics` and `/tag/fact-check` are topics the site writes about
      if (isListingUrl(absolute(href, baseUrlOf(context)))) return;

      // "Ethics" is an editor's code beside an article, elsewhere a department
      if (!isContentSite && /^ethics$/i.test(text)) return;

      // Check link text
      for (const pattern of EDITORIAL_PATTERNS.linkText) {
        if (pattern.test(text)) {
          foundLinks.push({ href, text: text.slice(0, 50) });
          return;
        }
      }

      // Check URL path
      for (const pattern of EDITORIAL_PATTERNS.urlPaths) {
        if (pattern.test(href)) {
          foundLinks.push({ href, text: text.slice(0, 50) || 'Editorial Policy' });
          return;
        }
      }

      if ((OWN_POLICY.text.test(text) || OWN_POLICY.path.test(href)) && leadsToOwnSite(context, href) === true) {
        foundLinks.push({ href, text: text.slice(0, 50) || 'Editorial Policy' });
      }
    });

    // Check for editorial signals in page content; a prompt or an example shown as code is not the page's own word
    const bodyText = bodyTextWithout($, 'script, style, noscript, pre, code');

    for (const [signalType, patterns] of Object.entries(EDITORIAL_SIGNALS)) {
      for (const pattern of patterns) {
        if (pattern.test(bodyText)) {
          foundSignals.push(signalType);
          break; // One match per signal type
        }
      }
    }

    // Check for Schema.org NewsArticle with review info
    let hasSchemaEditorial = false;
    $('script[type="application/ld+json"]').each((_, el) => {
      try {
        const content = $(el).html();
        if (content) {
          const data = JSON.parse(content);
          const checkSchema = (obj: unknown): void => {
            if (!obj || typeof obj !== 'object') return;
            const record = obj as Record<string, unknown>;

            // Check for review/correction properties
            if (record.reviewedBy || record.correction || record.editor) {
              hasSchemaEditorial = true;
            }

            if (Array.isArray(record['@graph'])) {
              for (const item of record['@graph']) {
                checkSchema(item);
              }
            }
          };
          checkSchema(data);
        }
      } catch {
        // Invalid JSON, skip
      }
    });

    if (hasSchemaEditorial) {
      foundSignals.push('schema.org editorial markup');
    }

    if (foundLinks.length > 0) {
      return {
        ruleId: 'eeat-editorial-policy',
        status: 'pass',
        score: 100,
        message: `Editorial policy page found${foundSignals.length > 0 ? ` with ${foundSignals.length} editorial signal${foundSignals.length > 1 ? 's' : ''}` : ''}`,
        details: {
          hasEditorialPolicy: true,
          links: foundLinks.slice(0, 3),
          signals: foundSignals,
        },
      };
    }

    if (foundSignals.length >= 2) {
      return {
        ruleId: 'eeat-editorial-policy',
        status: 'pass',
        score: 100,
        message: `Editorial signals found (${foundSignals.join(', ')}) but no dedicated policy page`,
        details: {
          hasEditorialPolicy: false,
          signals: foundSignals,
          recommendation: 'Consider creating a dedicated editorial policy page explaining your content standards',
        },
      };
    }

    if (foundSignals.length === 1) {
      return {
        ruleId: 'eeat-editorial-policy',
        status: 'pass',
        score: 100,
        message: `Editorial signal found (${foundSignals[0]}) - consider adding editorial policy page`,
        details: {
          hasEditorialPolicy: false,
          signals: foundSignals,
          recommendation: 'Create an editorial policy page to document your content quality standards',
        },
      };
    }

    if (isArticle && isPublication(context)) {
      const missing = missingLink(context, EDITORIAL);
      if (missing.settled) return notMeasured('eeat-editorial-policy', missing.message, undefined, 'not-applicable');
      return {
        ruleId: 'eeat-editorial-policy',
        status: 'warn',
        score: 50,
        message: missing.message,
        details: {
          hasEditorialPolicy: false,
          ...missing.details,
          signals: [],
          isContentSite: true,
          recommendation: 'Link your editorial policy from every article; if the site has none yet, publish one that explains how content is written, reviewed and corrected',
        },
      };
    }

    return notMeasured(
      'eeat-editorial-policy',
      isArticle
        ? 'The site does not say that it is a publication, so no editorial policy is asked of its articles'
        : 'Nothing says for certain that this page is an article of the publication, so no editorial policy is asked of it',
      { hasEditorialPolicy: false, signals: [], isContentSite: false },
      'not-applicable'
    );
  },
});
