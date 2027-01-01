import { isCertainArticle } from '../content/certain-article.js';
import { isArticlePage, isHomepageUrl } from '../content/page-kind.js';
import { writtenText } from '../content/utils/text-extractor.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { foldAccents } from './fold-accents.js';
import { pathOf } from './legal-link.js';
import { canNameAuthor, leadsToOwnSite } from './page-elements.js';
import type { Cheerio, CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext, RuleResult } from '../../types.js';
import { extractJsonLdScripts, extractTypedItems, resolveNode } from '../schema/utils.js';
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
/** The same in other languages, where a name follows: "Yazar: Ayşe Yılmaz", "Von Jane Doe" */
const OTHER_BYLINE_WORDS = /^(?:(?:yazar|yazan|autor(?:in)?|auteur|autore|text)\s*:?|von|par|por|di|door)\s+(?=\p{Lu})/iu;
const nameKey = (name: string): string => foldAccents(name).replace(/\s+/g, ' ').trim().replace(BYLINE_WORDS, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** What stands in the place of a name and is none: "Press Release" */
const LABEL = /^(?:press\s+release|news\s+release|announcement|basın\s+bülteni|pressemitteilung)/i;

/** A name is shorter than this; a longer text describes the company */
const NAME_WORDS = 8;

/**
 * The person a page's meta author names. Many sites leave the template's own
 * there: the agency that built the site, by its domain or as the designer too,
 * or a sentence about the company.
 */
function metaAuthorOf($: CheerioAPI): string {
  const author = $('meta[name="author" i]').attr('content')?.trim() ?? '';
  const designer = $('meta[name="designer" i]').attr('content')?.trim() ?? '';
  const isDomain = /^(?:https?:\/\/)?(?:[\w-]+\.)+[a-z]{2,}\/?$/i.test(author);
  return isDomain || nameKey(author) === nameKey(designer) || author.split(/\s+/).length > NAME_WORDS ? '' : author;
}

/** How the name of a group ends that keeps a site or writes for it: "The Example Team", "Bilgi İşlem Web Takımı" */
const UNIT = /(?:^|\s)(?:team|department|webmaster|tak[ıi]m[ıi]|ekibi|birimi|mudurlugu|daire baskanl[ıi]g[ıi])$/;
/** Lower case as Turkish and as English write it: "TAKIMI" is "takımı", "WEBMASTER" is no "webmaster" with a dot more */
const endsAsUnit = (name: string): boolean => ['en', 'tr'].some((language) => UNIT.test(foldAccents(name.trim().toLocaleLowerCase(language))));
/** "Ada Bell, Marketing Department" is a person: every part has to be a unit */
const isUnit = (name: string): boolean => name.trim() !== '' && name.split(/,|\s[-–—|/]\s/).filter((part) => part.trim() !== '').every(endsAsUnit);

/** Whether a name is the publisher's: its own, "Example Blog", or "Example – the example company" */
function isPublisher(name: string, publisher: Set<string>): boolean {
  return [name, ...name.split(/\s+[-–—|]\s+/)].some((part) => publisher.has(nameKey(part)) || publisher.has(nameKey(part.replace(/\s+(?:blog|team|staff|editors?|editorial(?:\s+team)?)$/i, ''))));
}

/** Two to four words that begin with a capital, as a person's name has: "Jane van Doe" */
const PERSON = /^\p{Lu}[\p{L}\p{M}'\u2019.-]*(?:\s+(?:v[ao]n|de[rnl]?|da|di|la|le|el|bin|al)){0,2}(?:\s+\p{Lu}[\p{L}\p{M}'\u2019.-]*){1,3}(?![\p{L}\p{N}])/u;
/** A name in a script without capitals, alone in its element */
const UNCASED = /^[\p{Lo}\p{M}\s.\u30fc\u30fb]{2,30}$/u;

/** The person a byline names to a reader, or null: a role, a company or an account name is none for certain */
function shownPerson($: CheerioAPI, authorElements: Element[], publisher: Set<string>): string | null {
  const nameIn = (text: string): string => text.replace(/\s+/g, ' ').trim().replace(BYLINE_WORDS, '').replace(OTHER_BYLINE_WORDS, '').trim();
  for (const el of authorElements) {
    // The box may hold more than the name: its first words before the whole of it
    const first = $(el).find('*').addBack().contents().toArray().filter((node) => node.type === 'text').map((node) => nameIn(node.data)).find((text) => /\p{L}/u.test(text)) ?? '';
    for (const text of [first, nameIn(writtenText($, el))]) {
      const name = PERSON.exec(text)?.[0] ?? (UNCASED.test(text) ? text : null);
      if (name && !isUnit(name) && !isPublisher(name, publisher) && !LABEL.test(name)) return name.slice(0, 60);
    }
  }
  return null;
}

/** What a person does at work, as it stands under their name */
const JOB_TITLE =
  /(?<!\p{L})(?:engineer|developer|specialist|manager|editor|writer|analyst|scientist|designer|consultant|researcher|strategist|architect|officer|founder|reporter|journalist|mühendisi?|uzmanı?|müdürü?|yöneticisi?|editörü?|danışmanı?|yazarı|redakteur(?:in)?|entwickler(?:in)?)(?!\p{L})/iu;

/** The line in an author's box that says what they do: "QA Engineer" */
function jobTitleOf($: CheerioAPI, authorElements: Element[]): string | null {
  for (const el of authorElements) {
    for (const line of [el, ...$(el).find('*').toArray()]) {
      const text = $(line).text().replace(/\s+/g, ' ').trim();
      if ($(line).children().length === 0 && text.split(' ').length <= NAME_WORDS && JOB_TITLE.test(text)) return text;
    }
  }
  return null;
}

/** Whether an author is named on the card of another post, with the link that opens it. Whatever the card is called, it is the closest box with a heading */
function standsOnCard($: CheerioAPI, el: Element): boolean {
  const named = $(el).closest('article, li, [class*="card" i]:not([class*="author" i])');
  const headed = $(el).parents().filter((_, box) => $(box).find('h1, h2, h3, h4').length > 0).first();
  return [named, headed].some((card) => card.length > 0 && card.find('h1').length === 0 && card.find('h2 a[href], h3 a[href], h4 a[href], a[href] h2, a[href] h3, a[href] h4').length === 1);
}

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

/** Whether a box says who the author is. `.author-articles` holds what the author wrote, not who they are */
function readsAsBio(element: Cheerio<Element>): boolean {
  return element.text().trim().length > 100 && element.find('article').length < 2 && element.find('h2, h3').length < MANY_HEADINGS;
}

/**
 * The bio in another author element than the first: a page often names the
 * author at its top, and says who that is below the text. The box around the
 * whole article is none, and neither is one whose text is links to more posts.
 */
function bioElsewhere($: CheerioAPI, elements: Element[]): Cheerio<Element> | null {
  for (const el of elements) {
    const element = $(el);
    if (!readsAsBio(element) || element.find('h1').length > 0) continue;
    const own = element.clone();
    own.find('a').remove();
    if (own.text().trim().length > 100) return element;
  }
  return null;
}

/**
 * The author's own page on this site: the address the markup gives the person,
 * or a `rel="author"` link. The homepage and this page are nobody's.
 */
function ownAuthorPage(context: AuditContext, personUrls: string[]): string | null {
  const { $ } = context;
  const here = pathOf(finalUrlOf(context), finalUrlOf(context));
  const linked = $('a[rel~="author"][href]').toArray().filter((el) => canNameAuthor($, el)).map((el) => $(el).attr('href')!);
  for (const href of [...personUrls, ...linked]) {
    if (leadsToOwnSite(context, href) !== true) continue;
    const page = new URL(href, baseUrlOf(context)).href;
    if (!isHomepageUrl(page) && pathOf(page, page) !== here) return page;
  }
  return null;
}

const POST_AUTHOR = 'a[href*="/author/"], a[rel~="author"], .author, .byline';

/**
 * Checks for author expertise indicators
 *
 * Beyond just having an author name, this rule checks for:
 * - Credentials and qualifications
 * - Professional experience indicators
 * - Social profiles (LinkedIn, etc.)
 * - Author bio with sufficient detail
 * - Link to author page
 *
 * Advisory: whether a writer's training matters is a question of the subject.
 * It asks only where an article names a person: in JSON-LD, or in a byline a
 * reader sees. An organization, and a name in `<meta name="author">` alone, is
 * none for certain.
 */
export const authorExpertiseRule = defineRule({
  id: 'eeat-author-expertise',
  name: 'Author Expertise',
  description: 'Looks for author credentials, bios and profile links that show expertise',
  category: 'eeat',
  weight: 8,
  advisory: true,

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
      // Not the <link rel="author"> of the head, which leads to humans.txt
      'a[rel~="author"]',
    ];

    let authorText = '';
    let authorBio = '';
    let hasAuthorLink = false;
    /** Addresses the markup gives a person named as author */
    const personUrls: string[] = [];
    /** Whether the markup names a person as author */
    let personNamed: string | null = null;
    /** Names JSON-LD gives as author without saying of what: "author": "Ada Bell" */
    const plainNames: string[] = [];
    const authorElements = $(authorSelectors.join(', ')).toArray().filter((el): el is Element => el.type === 'tag' && canNameAuthor($, el) && !LABEL.test($(el).text().trim()));

    for (const selector of authorSelectors) {
      const element = $(selector).filter((_, el) => el.type === 'tag' && canNameAuthor($, el)).first();
      if (element.length > 0) {
        const text = element.text().trim();
        if (text.length > 10) {
          authorText = text;

          // Check for bio (longer text)
          const bio = readsAsBio(element as Cheerio<Element>) ? element : bioElsewhere($, authorElements);
          if (bio) {
            authorBio = bio.text().trim();
            if (bio !== element) authorText = `${text} ${authorBio}`;
            signals.push(`Author bio found (${authorBio.length} chars)`);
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

            const authors: unknown[] = [record.author].flat();
            plainNames.push(...authors.filter((value) => typeof value === 'string'));

            for (const author of authors.map((value) => resolveNode($, value))) {
              if (!author) continue;

              if (author['@type'] === undefined && typeof author.name === 'string') plainNames.push(author.name);

              if ([author['@type']].flat().includes('Person') && typeof author.name === 'string' && author.name.trim() !== '' && !isUnit(author.name)) personNamed ??= author.name.trim();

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
                if (typeof author.url === 'string' && [author['@type']].flat().includes('Person')) personUrls.push(author.url);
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

    const jobTitle = jobTitleOf($, authorElements);
    if (jobTitle) signals.push(`Job title: ${jobTitle.slice(0, 60)}`);

    const metaAuthor = metaAuthorOf($);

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
    // A template's empty line for the author names nobody
    const namesSomebody = (el: Element): boolean => $(el).text().trim() !== '' || Boolean(el.attribs['content'] ?? el.attribs['href']) || $(el).find('img, svg, [content], a[href]').length > 0;
    const elementNamesAuthor = authorElements.some(namesSomebody);
    const hasAnyAuthor = metaAuthor !== '' || elementNamesAuthor;

    // A reference page signed "Angular Team", a shop's list of products: nobody
    // asks what their author has studied
    if (hasAnyAuthor && !isCertainArticle($, finalUrlOf(context))) {
      return notMeasured('eeat-author-expertise', 'Nothing says for certain that this page is an article, so nothing is asked of its author', undefined, 'not-applicable');
    }

    if (metaAuthor === '' && authorElements.length > 1 && authorElements.every((el) => standsOnCard($, el))) {
      return notMeasured('eeat-author-expertise', 'The authors named here belong to the posts this page lists', undefined, 'not-applicable');
    }

    const named = [...authorElements.map((el) => $(el).text()), metaAuthor].filter((name) => nameKey(name) !== '');
    const publisher = publisherNames($, finalUrlOf(context));
    if (named.length > 0 && named.every((name) => isPublisher(name, publisher))) {
      return notMeasured('eeat-author-expertise', 'The author named is the publisher itself, not a person with credentials', undefined, 'not-applicable');
    }

    const namesPerson = (name: string): boolean => nameKey(name) !== '' && !/^https?:|^\/|@/i.test(name.trim()) && !LABEL.test(name.trim()) && !isUnit(name) && !isPublisher(name, publisher);
    const authorPage = hasAnyAuthor ? ownAuthorPage(context, personUrls) : null;
    if (authorPage) {
      return {
        ruleId: 'eeat-author-expertise',
        status: 'pass',
        score: 100,
        message: "Names the author's own page on this site; this page itself says nothing of their expertise",
        details: {
          signals: ['Author page link found'],
          credentials,
          socialLinks,
          hasAuthorBio: false,
          hasAuthorLink: true,
          authorPage,
          recommendation: 'Consider adding more expertise indicators: credentials, detailed bio, social profiles',
        },
      };
    }

    if (isUnit(metaAuthor) && !authorElements.some((el) => namesSomebody(el) && nameKey($(el).text()) !== nameKey(metaAuthor)) && personNamed === null && !plainNames.some(namesPerson)) {
      return notMeasured('eeat-author-expertise', `The author named, ${metaAuthor}, is a team or a department, not a person with credentials`, undefined, 'not-applicable');
    }

    const person = (personNamed !== null && !isPublisher(personNamed, publisher) ? personNamed : null) ?? plainNames.find((name) => PERSON.test(name.trim()) && namesPerson(name))?.trim().slice(0, 60) ?? shownPerson($, authorElements, publisher);
    if (hasAnyAuthor && person === null) {
      return notMeasured('eeat-author-expertise', 'The author is not named as a person in a byline or in JSON-LD, so no credentials are asked', undefined, 'not-applicable');
    }

    if (hasAnyAuthor) {
      return {
        ruleId: 'eeat-author-expertise',
        status: 'warn',
        score: 50,
        message: `The page names ${person} as its author and does not say what makes them an expert, or link a page that does`,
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
