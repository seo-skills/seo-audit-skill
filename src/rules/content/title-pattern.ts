import { finalUrlOf } from '../../crawler/url-filter.js';
import { isHomepageUrl } from './page-kind.js';
import { foldersOf } from './utils/sections.js';
import { forwardsTo } from './utils/unread-page.js';
import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { DOCUMENT_TITLE } from '../document-title.js';
import { visibleText } from '../a11y/visible-text.js';
import { addressOf, noPageHere, oncePerCrawl } from '../../site/groups.js';
import { landingKey, redirectsTo } from '../../site/redirect-aliases.js';

const MIN_TITLES = 4;
const DOMINANT_SHARE = 0.6;
const SEPARATOR = /\s+[|\-–—•·»›]\s+/;

/** Without the dot JavaScript leaves on the small letter of a Turkish İ */
const lower = (text: string): string => text.toLowerCase().replace(/\u0307/g, '');

/** One name in capitals or not: "YALI" becomes small with an i, "Yalı" has an ı */
const sameName = (text: string): string => lower(text).replace(/ı/g, 'i');

function suffixOf(title: string): string | null {
  const parts = title.split(SEPARATOR);
  if (parts.length < 2) return null;
  const tail = parts[parts.length - 1].trim();
  if (tail.length < 2 || tail.length > 40) return null;
  return lower(tail);
}

const languageOf = (lang: string | undefined): string => lang?.trim().toLowerCase().split(/[-_]/)[0] ?? '';

/** The section a page is in or heads: `blog` for `/blog/news` and `/en/blog` */
const sectionOf = (url: string): string => foldersOf(url)[0] ?? '';

interface Endings {
  titles: number;
  /** The most common suffix, and the pages that end in it */
  dominant: string | null;
  dominantCount: number;
  /** How many titles each section has, and how many of them end in it */
  sections: Map<string, { titles: number; follow: number }>;
  /** The one section all of those pages are in, where the crawl has titles outside it too */
  section?: string;
}

/** How the crawl's titles end, by language: a German title ends in the German name of the site */
const titleEndings = oncePerCrawl((site) => {
  const byLanguage = new Map<string, Array<{ suffix: string | null; section: string }>>();
  for (const [url, info] of site.pages ?? []) {
    // The title of a URL that redirects is that of the page it leads to, counted there; an
    // error page's is the server's
    if (!info.title || redirectsTo(site, url) !== undefined || noPageHere(site, url) !== undefined) continue;
    const title = { suffix: suffixOf(info.title), section: sectionOf(landingKey(site, url)) };
    const language = languageOf(info.lang);
    const known = byLanguage.get(language);
    if (known) known.push(title);
    else byLanguage.set(language, [title]);
  }
  const whole = endingsOf([...byLanguage.values()].flat());
  const host = lettersOf(URL.canParse(site.entryUrl) ? new URL(site.entryUrl).hostname : '');
  return new Map(
    [...byLanguage].map(([language, titles]) => {
      const own = endingsOf(titles);
      return [language, own.dominant && whole.dominant && misspells(own.dominant, whole.dominant, host) ? whole : own];
    })
  );
});

const lettersOf = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Whether an ending is the site's name with one letter wrong: the site's ending stands in its host name, and this one does not */
function misspells(ending: string, siteEnding: string, host: string): boolean {
  const [own, right] = [lettersOf(ending), lettersOf(siteEnding)];
  if (own === right || right.length < 5 || !host.includes(right) || Math.abs(own.length - right.length) > 1) return false;
  let start = 0;
  while (start < Math.min(own.length, right.length) && own[start] === right[start]) start++;
  const [a, b] = [own.slice(start), right.slice(start)];
  return a.slice(1) === b.slice(1) || a === b.slice(1) || a.slice(1) === b;
}

function endingsOf(titles: ReadonlyArray<{ suffix: string | null; section: string }>): Endings {
  const counts = new Map<string, { suffix: string; count: number }>();
  for (const { suffix } of titles) {
    if (!suffix) continue;
    const known = counts.get(sameName(suffix));
    if (!known) counts.set(sameName(suffix), { suffix, count: 1 });
    else {
      known.count++;
      if (suffix.includes('ı')) known.suffix = suffix;
    }
  }
  let dominant: string | null = null;
  let dominantCount = 0;
  for (const { suffix, count } of counts.values()) {
    if (count > dominantCount) {
      dominant = suffix;
      dominantCount = count;
    }
  }
  const name = sameName(dominant ?? '');
  const sections = new Set(titles.filter(({ suffix }) => suffix !== null && sameName(suffix) === name).map(({ section }) => section));
  const [section] = sections;
  const confined = sections.size === 1 && section && titles.some((title) => title.section !== section);
  const bySection = new Map<string, { titles: number; follow: number }>();
  for (const title of titles) {
    const known = bySection.get(title.section) ?? { titles: 0, follow: 0 };
    known.titles++;
    if (title.suffix !== null && sameName(title.suffix) === name) known.follow++;
    bySection.set(title.section, known);
  }
  return { titles: titles.length, sections: bySection, dominant, dominantCount, ...(confined && { section }) };
}

/**
 * Rule: Title template outlier
 *
 * Most sites end titles the same way. A page that drops the shared suffix
 * is usually a template that was not applied. Fewer than four titles is
 * not a pattern. Each language of a site has a suffix of its own, and one that
 * only the podcast's or the blog's titles have is asked of that section alone.
 * The site's name with a letter missing is no suffix of a language's own.
 */
export const titlePatternRule = defineRule({
  id: 'content-title-pattern',
  name: 'Title Template',
  description: 'Checks that the page title follows the suffix most of the site uses',
  category: 'content',
  weight: 3,
  run: (context: AuditContext) => {
    const site = context.site;
    const pages = site?.pages;
    if (!pages || site.pageCount < MIN_TITLES) {
      return notMeasured(
        'content-title-pattern',
        'A title template needs a crawl of at least four titled pages', undefined, 'needs-crawl'
      );
    }

    const missing = noPageHere(site, context.url);
    if (missing !== undefined) return notMeasured('content-title-pattern', `Not judged: ${missing}`, undefined, 'not-compared');

    const page = redirectsTo(site, context.url);
    if (page !== undefined) {
      return notMeasured('content-title-pattern', `Not compared: redirects to ${addressOf(site, page)}`, undefined, 'not-compared');
    }

    const target = forwardsTo(context);
    if (target !== null) {
      return notMeasured('content-title-pattern', `Not compared: forwards to ${target} at once`, undefined, 'not-compared');
    }

    const key = site.normalize(context.url);
    const record = pages.get(key);
    const language = languageOf(record ? record.lang : context.$('html').attr('lang'));
    const { titles, dominant, dominantCount, section, sections } = titleEndings(site).get(language) ?? { titles: 0, dominant: null, dominantCount: 0, sections: undefined };
    if (titles < MIN_TITLES) {
      return pass('content-title-pattern', `Fewer than four titles${language && ` in "${language}"`} to infer a template`, { titles });
    }
    if (!dominant || dominantCount / titles < DOMINANT_SHARE) {
      return pass('content-title-pattern', 'Titles do not share one suffix', { titles });
    }

    const own = record?.title
      ?? visibleText(context.$(DOCUMENT_TITLE).first().text().replace(/\s+/g, ' '));
    if (!own) {
      return pass('content-title-pattern', 'This page has no title to compare', { dominant });
    }

    // A homepage usually leads with the brand instead of ending with it
    if (isHomepageUrl(finalUrlOf(context), context.$)) {
      return pass('content-title-pattern', 'The homepage title is not held to the suffix', { dominant });
    }

    const name = sameName(dominant);
    if (sameName(suffixOf(own) ?? '') === name || sameName(own.trim()) === name) {
      return pass('content-title-pattern', `Title follows the site suffix "${dominant}"`, {
        dominant,
      });
    }

    // A title that names the site in another place carries the brand already
    if (sameName(own).includes(name)) {
      return pass('content-title-pattern', `Title names "${dominant}" itself`, { dominant });
    }

    if (section !== undefined && sectionOf(landingKey(site, key)) !== section) {
      return pass('content-title-pattern', `Only titles under /${section}/ end in "${dominant}", and this page is not there`, { dominant, section });
    }

    // A blog that leaves the name out of its titles has a template too: this one
    const here = sectionOf(landingKey(site, key));
    const around = sections?.get(here);
    if (here !== '' && around && around.titles >= MIN_TITLES && around.follow * 2 <= around.titles) {
      return pass('content-title-pattern', `Titles under /${here}/ do not share the suffix "${dominant}": ${around.follow} of ${around.titles} end in it`, { dominant, section: here, sectionTitles: around.titles, sectionFollow: around.follow });
    }

    return warn(
      'content-title-pattern',
      `Title does not use the ${section === undefined ? 'site' : `/${section}/`} suffix "${dominant}" shared by ${dominantCount} pages`,
      {
        title: own,
        dominant,
        dominantCount,
        ...(section !== undefined && { section }),
        recommendation: `End the title with the same separator and "${dominant}" the rest of the ${section === undefined ? 'site' : 'section'} uses, or drop the suffix everywhere.`,
      }
    );
  },
});
