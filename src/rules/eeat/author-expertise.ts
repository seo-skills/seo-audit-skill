import { isArticlePage, readsAsArticle } from '../content/page-kind.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { canNameAuthor } from './page-elements.js';
import type { Element } from 'domhandler';
import type { AuditContext, RuleResult } from '../../types.js';
import { extractJsonLdScripts, extractTypedItems } from '../schema/utils.js';
import { defineRule, notMeasured } from '../define-rule.js';

/**
 * Credential patterns for expertise detection
 */
const CREDENTIAL_PATTERNS = [
  // Medical/Health
  /\b(M\.?D\.?|D\.?O\.?|Ph\.?D\.?|Pharm\.?D\.?|D\.?N\.?P\.?|R\.?N\.?|N\.?P\.?|P\.?A\.?-C)\b/g,
  /\b(Board[-\s]?Certified|Licensed\s+\w+|Registered\s+\w+)\b/gi,
  // Legal
  /\b(J\.?D\.?|Esq\.?|Attorney|Lawyer|Bar[-\s]?Certified)\b/gi,
  // Financial
  /\b(C\.?P\.?A\.?|C\.?F\.?A\.?|C\.?F\.?P\.?|Series\s+\d+|FINRA)\b/gi,
  // Academic/Technical
  /\b(Professor|Dr\.|Doctorate|Master'?s?|MBA|M\.?S\.?|B\.?S\.?|B\.?A\.?)\b/g,
  // Experience indicators
  /\b(\d+\+?\s*years?\s*(of\s+)?experience)\b/gi,
  /\b(Senior|Lead|Principal|Chief|Director|Head\s+of)\b/gi,
  // Certifications
  /\b(Certified|Accredited|Licensed|Registered)\s+\w+/gi,
];

/**
 * Social profile patterns
 */
const SOCIAL_PATTERNS = {
  linkedin: /linkedin\.com\/in\//i,
  twitter: /twitter\.com\/|x\.com\//i,
  github: /github\.com\//i,
  scholar: /scholar\.google\./i,
  orcid: /orcid\.org\//i,
};

/** What a page writes before the name of its author */
const BYLINE_WORDS = /^\W*(?:(?:written|posted|published)\s+)?(?:(?:by|authors?)\b(?:\s*\(s\))?)[\s:]*/i;
const nameKey = (name: string): string => name.replace(/\s+/g, ' ').trim().replace(BYLINE_WORDS, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** The names the page gives its own site and publisher */
function publisherNames($: AuditContext['$'], url: string): Set<string> {
  const names = $('meta[property="og:site_name" i], meta[name="application-name" i]').toArray().map((el) => $(el).attr('content') ?? '');
  for (const script of extractJsonLdScripts($)) {
    for (const { type, data } of extractTypedItems(script)) {
      if (/^WebSite$|Organization$|^Corporation$/.test(type) && typeof data.name === 'string') names.push(data.name);
    }
  }
  names.push(new URL(url).hostname.replace(/^www\./, '').split('.')[0]);
  return new Set(names.map(nameKey).filter(Boolean));
}

/** A box with this many headings lists posts */
const MANY_HEADINGS = 4;

const POST_AUTHOR = 'a[href*="/author/"], [rel="author"], .author, .byline';

/**
 * Checks for author expertise indicators
 *
 * Beyond just having an author name, this rule checks for:
 * - Credentials and qualifications
 * - Professional experience indicators
 * - Social profiles (LinkedIn, etc.)
 * - Author bio with sufficient detail
 * - Link to author page
 */
export const authorExpertiseRule = defineRule({
  id: 'eeat-author-expertise',
  name: 'Author Expertise',
  description: 'Looks for author credentials, bios and profile links that show expertise',
  category: 'eeat',
  weight: 8,

  run(context: AuditContext): RuleResult {
    const { $ } = context;
    // The authors a homepage or a listing shows belong to the posts it links to
    if ($(POST_AUTHOR).length > 1 && !isArticlePage($, finalUrlOf(context))) {
      return notMeasured('eeat-author-expertise', 'The authors named here belong to the posts this page lists', undefined, 'not-applicable');
    }
    const signals: string[] = [];
    const credentials: string[] = [];
    const socialLinks: string[] = [];

    // 1. Find author-related elements
    const authorSelectors = [
      '.author',
      '.byline',
      '.post-author',
      '.article-author',
      '.author-bio',
      '.author-info',
      '.author-box',
      '[class*="author"]',
      '[itemprop="author"]',
      '[rel="author"]',
    ];

    let authorText = '';
    let authorBio = '';
    let hasAuthorLink = false;

    for (const selector of authorSelectors) {
      const element = $(selector).filter((_, el) => el.type === 'tag' && canNameAuthor($, el)).first();
      if (element.length > 0) {
        const text = element.text().trim();
        if (text.length > 10) {
          authorText = text;

          // Check for bio (longer text)
          // `.author-articles` holds what the author wrote, not who they are
          if (text.length > 100 && element.find('article').length < 2 && element.find('h2, h3').length < MANY_HEADINGS) {
            authorBio = text;
            signals.push(`Author bio found (${text.length} chars)`);
          }

          // Check for author page link
          const authorLink = element.find('a[href*="author"], a[href*="team"], a[href*="about"]').first();
          if (authorLink.length > 0) {
            hasAuthorLink = true;
            signals.push('Author page link found');
          }

          break;
        }
      }
    }

    // 2. Check Schema.org for author details
    $('script[type="application/ld+json"]').each((_, el) => {
      try {
        const content = $(el).html();
        if (content) {
          const data = JSON.parse(content);

          const checkAuthorSchema = (obj: unknown): void => {
            if (!obj || typeof obj !== 'object') return;
            const record = obj as Record<string, unknown>;

            for (const author of [record.author].flat() as Array<Record<string, unknown> | null>) {
              if (!author || typeof author !== 'object') continue;

              // Check for description/bio
              if (author.description && typeof author.description === 'string') {
                if (author.description.length > 50) {
                  signals.push('Schema.org author description found');
                  authorBio = authorBio || author.description;
                }
              }

              // Check for jobTitle
              if (author.jobTitle) {
                signals.push(`Schema.org jobTitle: ${author.jobTitle}`);
              }

              // Check for sameAs (social links)
              if (Array.isArray(author.sameAs)) {
                for (const link of author.sameAs) {
                  if (typeof link === 'string') {
                    for (const [platform, pattern] of Object.entries(SOCIAL_PATTERNS)) {
                      if (pattern.test(link)) {
                        socialLinks.push(platform);
                      }
                    }
                  }
                }
              }

              // Check for author URL
              if (author.url) {
                hasAuthorLink = true;
              }
            }

            if (Array.isArray(record['@graph'])) {
              for (const item of record['@graph']) {
                checkAuthorSchema(item);
              }
            }
          };

          for (const item of [data].flat()) checkAuthorSchema(item);
        }
      } catch {
        // Invalid JSON, skip
      }
    });

    // 3. Check for credentials in author area
    const textToCheck = authorText || authorBio || '';
    for (const pattern of CREDENTIAL_PATTERNS) {
      const matches = textToCheck.match(pattern);
      if (matches) {
        for (const match of matches) {
          if (!credentials.includes(match)) {
            credentials.push(match);
          }
        }
      }
    }

    if (credentials.length > 0) {
      signals.push(`Credentials found: ${credentials.slice(0, 3).join(', ')}${credentials.length > 3 ? '...' : ''}`);
    }

    const authorElements = $(authorSelectors.join(', ')).toArray().filter((el): el is Element => el.type === 'tag' && canNameAuthor($, el));
    const metaAuthor = $('meta[name="author" i]').attr('content')?.trim() ?? '';

    // 4. Check for social links in page. The profiles on a page about the
    // leadership are the leaders', where nobody is named as its author
    const hasAuthor = authorElements.length > 0 || metaAuthor !== '' || hasAuthorLink || signals.length > 0;
    $(hasAuthor ? 'a[href]' : []).each((_, el) => {
      const href = $(el).attr('href') || '';
      // Only check links in author-related areas or with author-related classes
      const isAuthorRelated = $(el).closest('[class*="author"], [class*="bio"], .byline').length > 0;

      if (isAuthorRelated) {
        for (const [platform, pattern] of Object.entries(SOCIAL_PATTERNS)) {
          if (pattern.test(href) && !socialLinks.includes(platform)) {
            socialLinks.push(platform);
          }
        }
      }
    });

    if (socialLinks.length > 0) {
      signals.push(`Social profiles: ${socialLinks.join(', ')}`);
    }

    // Evaluate results
    const hasExpertise = credentials.length > 0 || authorBio.length > 100 || socialLinks.length >= 2;

    if (signals.length >= 3 || (hasExpertise && signals.length >= 2)) {
      return {
        ruleId: 'eeat-author-expertise',
        status: 'pass',
        score: 100,
        message: `Strong author expertise signals found (${signals.length} indicators)`,
        details: {
          signals,
          credentials,
          socialLinks,
          hasAuthorBio: authorBio.length > 100,
          hasAuthorLink,
        },
      };
    }

    if (signals.length > 0) {
      return {
        ruleId: 'eeat-author-expertise',
        status: 'pass',
        score: 100,
        message: `Author expertise signals found (${signals.length} indicator${signals.length > 1 ? 's' : ''})`,
        details: {
          signals,
          credentials,
          socialLinks,
          hasAuthorBio: authorBio.length > 100,
          hasAuthorLink,
          recommendation: 'Consider adding more expertise indicators: credentials, detailed bio, social profiles',
        },
      };
    }

    // Check if there's an author at all (from author-byline rule context)
    const hasAnyAuthor = authorElements.length > 0 || $('meta[name="author" i]').length > 0;

    // A reference page signed "Angular Team", a shop's list of products: nobody
    // asks what their author has studied
    if (hasAnyAuthor && !readsAsArticle($, finalUrlOf(context))) {
      return notMeasured('eeat-author-expertise', 'Not an article, so its author needs no credentials', undefined, 'not-applicable');
    }

    const named = [...authorElements.map((el) => $(el).text()), metaAuthor].map(nameKey).filter(Boolean);
    const publisher = publisherNames($, finalUrlOf(context));
    if (named.length > 0 && named.every((name) => publisher.has(name))) {
      return notMeasured('eeat-author-expertise', 'The author named is the publisher itself, not a person with credentials', undefined, 'not-applicable');
    }

    if (hasAnyAuthor) {
      return {
        ruleId: 'eeat-author-expertise',
        status: 'warn',
        score: 50,
        message: 'Author found but no expertise indicators detected',
        details: {
          signals: [],
          credentials: [],
          socialLinks: [],
          recommendation: 'Add author credentials, bio, and professional social links to establish expertise',
        },
      };
    }

    // No author to judge: eeat-author-byline reports the missing byline.
    return notMeasured('eeat-author-expertise', 'No author present - expertise check not applicable', {
      signals: [],
      note: 'This check requires author attribution. See eeat-author-byline rule.',
    }, 'not-applicable');
  },
});
