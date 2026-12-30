import type { Element } from 'domhandler';
import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, notMeasured } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isArticlePage, isDocumentationUrl, isHomepageUrl } from '../content/page-kind.js';
import { extractJsonLdScripts, extractTypedItems } from '../schema/utils.js';
import { inMainContent, isLinkIndex } from '../content/utils/text-extractor.js';
import { counted } from '../count.js';

/**
 * Authoritative domain patterns
 */
const AUTHORITATIVE_DOMAINS = {
  government: [
    /(?:^|\.)europa\.eu$/i, // The institutions of the European Union
    /\.gov$/i,
    /\.gov\.[a-z]{2}$/i, // e.g., .gov.uk
    /\.mil$/i,
  ],
  education: [
    /\.edu$/i,
    /\.edu\.[a-z]{2}$/i,
    /\.ac\.[a-z]{2}$/i, // e.g., .ac.uk
  ],
  organizations: [
    // Anyone can register a .org: these set standards or are encyclopaedias
    /(?:^|\.)(?:w3|whatwg|ietf|rfc-editor|iso|ieee|unicode|wikipedia|wikidata|un|worldbank|oecd|amnesty|icrc)\.org$/i,
    /who\.int$/i,
    /(?:^|\.)wipo\.int$/i,
    /cdc\.gov$/i,
    /nih\.gov$/i,
    /fda\.gov$/i,
    /mayoclinic\.org$/i,
    /webmd\.com$/i,
    /healthline\.com$/i,
  ],
  research: [
    /pubmed/i,
    /ncbi\.nlm\.nih\.gov/i,
    /scholar\.google/i,
    /jstor\.org/i,
    /sciencedirect\.com/i,
    /nature\.com/i,
    /springer\.com/i,
    /wiley\.com/i,
    /researchgate\.net/i,
    /arxiv\.org/i,
    /doi\.org/i,
    // Peer-reviewed journals of medicine
    /(?:^|\.)(?:jamanetwork|nejm|bmj|thelancet)\.(?:com|org)$/i,
  ],
  news: [
    /reuters\.com$/i,
    /apnews\.com$/i,
    /bbc\.(com|co\.uk)$/i,
    /nytimes\.com$/i,
    /washingtonpost\.com$/i,
    /theguardian\.com$/i,
    /wsj\.com$/i,
    /economist\.com$/i,
  ],
};

/**
 * Citation markup patterns
 */
const CITATION_SELECTORS = [
  '.citation',
  '.reference',
  '.footnote',
  '.endnote',
  '[class*="cite"]',
  '[class*="source"]',
  '[class*="reference"]',
  'sup a[href^="#"]', // Footnote-style
  '.bibliography',
  '.works-cited',
];

/**
 * Checks whether the content links out to authoritative sources for its claims
 *
 * Quality content often cites authoritative sources to back up claims.
 * This is especially important for YMYL content.
 */
/**
 * A button that posts the page to a network, hands it to a chat assistant as a
 * question, or adds the site to the reader's preferred sources leads to no source
 */
const SHARES = new RegExp(
  [
    /\/sharer|\/intent\/|\/share(?:article|-?offsite)?(?:[/?]|$)|\/submit\?|\/pin\/create|whatsapp\.com\/send|\/share\/url/.source,
    // A number is the company's own line, under a floating button
    /\/\/wa\.me\/(?:\?(?:.*&)?text=|\+?\d+(?:[/?]|$))|\/\/share\.flipboard\.com\//.source,
    /\/\/(?:www\.)?google\.com\/preferences\/source/.source,
    // The question asked of an assistant; `udm=50` is the search engine's own
    /\/\/(?:chat\.openai\.com|(?:www\.)?(?:chatgpt\.com|perplexity\.ai|claude\.ai|grok\.com))\/[^?]*\?(?:.*&)?q=/.source,
    /\/\/(?:x|twitter)\.com\/i\/grok\?/.source,
    /\/\/(?:www\.)?google\.com\/search\?(?:.*&)?udm=50(?:&|$)/.source,
  ].join('|'),
  'i'
);

/**
 * The registrable part of a hostname, approximately: the last two labels, or
 * three under a country second level such as co.uk. Enough to tell a
 * publisher's own subdomains from the sources it cites.
 */
function siteOf(hostname: string): string {
  const labels = hostname.toLowerCase().split('.');
  const countrySecondLevel =
    labels.length > 2 &&
    labels[labels.length - 1].length === 2 &&
    /^(co|com|ac|gov|org|net|edu)$/.test(labels[labels.length - 2]);
  return labels.slice(countrySecondLevel ? -3 : -2).join('.');
}

export const citationsRule = defineRule({
  id: 'eeat-citations',
  name: 'Citations',
  description: 'Checks whether the content links out to authoritative sources for its claims',
  category: 'eeat',
  weight: 6,

  run(context: AuditContext): RuleResult {
    const { $ } = context;
    // The site is the host that served the page, after redirects
    const currentDomain = new URL(finalUrlOf(context)).hostname;
    const currentSite = siteOf(currentDomain);

    const isOwn = (domain: string): boolean => siteOf(domain) === currentSite;
    /** Linked .org sites: what they are the address does not tell */
    const otherOrg = new Set<string>();
    /** Linked documentation: the first source on the product it is of, and no authority on another subject */
    const documentation = new Set<string>();

    const citations: Array<{
      href: string;
      domain: string;
      type: string;
      hasNofollow: boolean;
    }> = [];

    // Check external links. Citations live in the content: links in the
    // navigation, header, footer or sidebar are site chrome, not sources.
    $('a[href^="http"]').each((_, el) => {
      if (!inMainContent($, el)) return;
      const href = $(el).attr('href') || '';
      const rel = $(el).attr('rel') || '';

      try {
        const linkUrl = new URL(href);
        const domain = linkUrl.hostname;

        // Skip the publisher's own sites (developer.mozilla.org citing
        // www.mozilla.org is not an outside source)
        if (isOwn(domain)) return;
        if (/\.org$/i.test(domain)) otherOrg.add(domain);
        else if (isDocumentationUrl(href)) documentation.add(domain);

        // Check if it's an authoritative domain
        for (const [type, patterns] of Object.entries(AUTHORITATIVE_DOMAINS)) {
          for (const pattern of patterns) {
            // The hostname only: the full href let bsky.app/profile/x.org match .org$
            if (pattern.test(domain)) {
              citations.push({
                href: href.slice(0, 100),
                domain,
                type,
                hasNofollow: rel.includes('nofollow'),
              });
              return; // Only count each link once
            }
          }
        }
      } catch {
        // Invalid URL, skip
      }
    });

    // Check for citation markup, in the page or in its JSON-LD
    let hasCitationMarkup = extractJsonLdScripts($)
      .flatMap((script) => extractTypedItems(script))
      .some(({ data }) => [data.citation ?? []].flat().length > 0);
    for (const selector of CITATION_SELECTORS) {
      if ($(selector).length > 0) {
        hasCitationMarkup = true;
        break;
      }
    }

    // Check for references/sources section
    const hasReferencesSection = $('h2, h3, h4').filter((_, el) => {
      // "Resources" in the footer is a menu
      return /\b(?:references|sources|bibliography|works cited|further reading)\b/i.test($(el).text()) && inMainContent($, el);
    }).length > 0;

    // Group citations by type
    const citationsByType: Record<string, number> = {};
    for (const citation of citations) {
      citationsByType[citation.type] = (citationsByType[citation.type] || 0) + 1;
    }

    // Check for nofollow on citations (generally not recommended)
    const nofollowedCitations = citations.filter((c) => c.hasNofollow);

    if (citations.length >= 3) {
      return {
        ruleId: 'eeat-citations',
        status: 'pass',
        score: 100,
        message: `Strong citation profile: ${citations.length} authoritative sources cited`,
        details: {
          citationCount: citations.length,
          citationsByType,
          hasCitationMarkup,
          hasReferencesSection,
          nofollowedCount: nofollowedCitations.length,
          citations: citations.slice(0, 5),
          ...(nofollowedCitations.length > 0 && {
            recommendation: 'Consider removing nofollow from citations to authoritative sources',
          }),
        },
      };
    }

    if (citations.length >= 1) {
      return {
        ruleId: 'eeat-citations',
        status: 'pass',
        score: 100,
        message: `${citations.length} authoritative source${citations.length > 1 ? 's' : ''} cited`,
        details: {
          citationCount: citations.length,
          citationsByType,
          hasCitationMarkup,
          hasReferencesSection,
          citations: citations.slice(0, 5),
          recommendation: 'Consider adding more citations to authoritative sources (.gov, .edu, research papers)',
        },
      };
    }

    // Check if page has external links at all. On a page with a <main> its text
    // is in there; a survey or a banner beside it is the site's. A template may
    // also wrap its header and its footer in one
    const main = $('main').filter((_, el) => $(el).parents('header, footer, nav, aside').length === 0);
    const inText = (el: Element): boolean => main.text().trim() === '' || $(el).closest(main).length > 0;
    const externalLinkCount = $('a[href^="http"]').filter((_, el) => {
      const href = $(el).attr('href') || '';
      try {
        // `rel="me"` is the author's own profile
        return !isOwn(new URL(href).hostname) && !$(el).is('[rel~="me" i]') && !SHARES.test(href) && inMainContent($, el) && inText(el);
      } catch {
        return false;
      }
    }).length;

    const pageUrl = finalUrlOf(context);
    const unknown = otherOrg.size + documentation.size;
    if (unknown > 0 && isArticlePage($, pageUrl) && !isHomepageUrl(pageUrl) && !isLinkIndex($)) {
      const linked = [
        ...(otherOrg.size > 0 ? [`${counted(otherOrg.size, '.org site')}, such as ${[...otherOrg][0]}`] : []),
        ...(documentation.size > 0 ? [`the documentation at ${[...documentation][0]}${documentation.size > 1 ? ` and ${documentation.size - 1} more` : ''}`] : []),
      ];
      return notMeasured(
        'eeat-citations',
        `The article links to ${linked.join(' and ')}; whether ${unknown === 1 ? 'it is an authority' : 'they are authorities'} on the subject cannot be told from the address`,
        {
          citationCount: 0,
          externalLinkCount,
          ...(otherOrg.size > 0 && { orgSites: [...otherOrg].slice(0, 5) }),
          ...(documentation.size > 0 && { documentationSites: [...documentation].slice(0, 5) }),
          hasCitationMarkup,
          hasReferencesSection,
        },
        'could-not-verify'
      );
    }
    if (externalLinkCount > 0 && isArticlePage($, pageUrl) && !isHomepageUrl(pageUrl) && !isLinkIndex($)) {
      return {
        ruleId: 'eeat-citations',
        status: 'warn',
        score: 50,
        message: `${counted(externalLinkCount, 'external link')} found, but none to a site on this check's list of authorities (government, universities, standards, research, large news sites)`,
        details: {
          citationCount: 0,
          externalLinkCount,
          hasCitationMarkup,
          hasReferencesSection,
          recommendation: 'Link each claim to the source it rests on: official statistics, a study, a standard. If a source you link is an authority on this subject, nothing is missing.',
        },
      };
    }

    return {
      ruleId: 'eeat-citations',
      status: 'pass',
      score: 100,
      message:
        externalLinkCount > 0
          ? `${counted(externalLinkCount, 'external link')}, none to a site on the list of authorities; only an article is asked to cite one`
          : 'No external citations found (may not be needed for this content type)',
      details: {
        citationCount: 0,
        hasCitationMarkup,
        hasReferencesSection,
        recommendation: 'For content making claims, consider citing authoritative sources to build credibility',
      },
    };
  },
});
