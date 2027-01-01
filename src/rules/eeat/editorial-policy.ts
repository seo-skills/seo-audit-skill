import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { isArticlePage, isListingUrl } from '../content/page-kind.js';
import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule } from '../define-rule.js';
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
function isAnnouncement(url: string): boolean {
  try {
    return new URL(url).pathname.split('/').filter(Boolean).slice(0, -1).some((folder) => ANNOUNCES.test(folder));
  } catch {
    return false;
  }
}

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
 * especially for news and YMYL content.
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

    // No editorial policy - warn for content sites
    if (isContentSite) {
      return {
        ruleId: 'eeat-editorial-policy',
        status: 'warn',
        score: 50,
        message: 'No editorial policy linked from this page - recommended for content-focused sites',
        details: {
          hasEditorialPolicy: false,
          signals: [],
          isContentSite: true,
          recommendation: 'Link your editorial policy from every article; if the site has none yet, publish one that explains how content is written, reviewed and corrected',
        },
      };
    }

    return {
      ruleId: 'eeat-editorial-policy',
      status: 'pass',
      score: 100,
      message: 'No editorial policy (may not be applicable for this site type)',
      details: {
        hasEditorialPolicy: false,
        signals: [],
        isContentSite: false,
      },
    };
  },
});
