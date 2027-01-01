import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { goesWithH1, listsOtherPages } from './page-kind.js';
import { extractJsonLdScripts, extractTypedItems } from '../schema/utils.js';

interface DatedSource {
  name: string;
  year: number;
}

function yearOf(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = value.match(/\b(19|20)\d{2}\b/);
  return match ? Number(match[0]) : null;
}

function yearInPath(url: string): number | null {
  try {
    const match = new URL(url).pathname.match(/\/(20\d{2})(?:\/|$)/);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

/** "Updated May 25, 2022" beside an article of 2021, in the languages the link-text lists read */
const UPDATED = /\b(?:(?:last\s+)?(?:updated|modified|revised|edited|reviewed)|aktualisiert|bearbeitet|mis\s+à\s+jour|actualizado|modificado|atualizado|aggiornato|bijgewerkt|güncelle(?:ndi|me|nme))(?=$|[\s:,.])/i;

/** Whether a `<time>` says it is the day of an update, itself or in the words just before it */
function isUpdateDate($: CheerioAPI, el: Element): boolean {
  if ($(el).closest('[itemprop="dateModified"]').length > 0) return true;
  if (/(?:^|[-_\s])(?:updated|modified)(?:$|[-_\s])/i.test($(el).attr('class') ?? '')) return true;
  const before = $(el).parent().contents().toArray();
  const words = before.slice(0, before.indexOf(el)).map((node) => $(node).text()).join(' ').replace(/\s+/g, ' ').trim();
  return UPDATED.test(words.slice(-30)) || UPDATED.test($(el).text());
}

/** Whether a date stands in a box named for related pages: `related-posts`, `post_related` */
const inRelatedBox = ($: CheerioAPI, el: Element): boolean =>
  $(el).closest('[class*="related" i]').length > 0 &&
  $(el).parents('[class*="related" i]').addBack('[class*="related" i]').toArray().some((box) => /(?:^|[\s_-])related(?:$|[\s_-])/i.test($(box).attr('class') ?? ''));

/** Whether a date stands in an article whose title is a link to another page: an entry of a list */
function inEntry($: CheerioAPI, el: Element, page: string): boolean {
  const href = $(el).closest('article').find('h1, h2, h3, h4').first().find('a[href]').attr('href');
  if (href === undefined || !URL.canParse(href, page)) return false;
  const pathOf = (url: URL): string => url.pathname.replace(/\/+$/, '');
  return pathOf(new URL(href, page)) !== pathOf(new URL(page));
}

/**
 * Rule: Published dates disagree
 *
 * A page can state its year in schema datePublished, in a time element, and
 * in the URL. A visible date that matches dateModified is the update date, a
 * different fact, and is no conflict.
 * One source is not a disagreement.
 */
export const dateAgreementRule = defineRule({
  id: 'content-date-agreement',
  name: 'Date Agreement',
  description:
    'Checks that schema datePublished, visible time elements, and a year in the URL agree',
  category: 'content',
  weight: 5,
  run: (context: AuditContext) => {
    let published: number | null = null;
    // The first issue of 2027 comes out in December 2026, and its address names the issue
    let isIssue = false;
    // A page often shows only when it was last updated
    const modified = new Set<number>();
    for (const script of extractJsonLdScripts(context.$)) {
      for (const item of extractTypedItems(script)) {
        const updated = yearOf(item.data.dateModified);
        if (updated !== null) modified.add(updated);
        if (published !== null) continue;
        published = yearOf(item.data.datePublished);
        isIssue = published !== null && [item.data['@type']].flat().includes('PublicationIssue');
      }
    }

    const { $ } = context;
    // Among several articles, one without the H1 is the card of another page, with its date
    const hasH1 = $('h1').length > 0;
    const severalArticles = $('article').length > 1 && hasH1;
    const visible = new Set<number>();
    // Without an H1 every date is read, but on a list each is that of an entry
    const listsEntries = !hasH1 && listsOtherPages($, finalUrlOf(context));
    $('time[datetime]').each((_, el) => {
      if (listsEntries || inRelatedBox($, el) || inEntry($, el, finalUrlOf(context))) return;
      const article = $(el).closest('article');
      if (severalArticles && article.length > 0 && article.find('h1').length === 0) return;
      // So is one under a lower heading: "Related posts", and the title and day of each
      if (hasH1 && !goesWithH1($, el)) return;
      // `<time datetime="">Dec 1, 2026</time>`: the reader sees the text
      const year = yearOf($(el).attr('datetime')?.trim() || $(el).text());
      if (year === null) return;
      if (isUpdateDate($, el)) modified.add(year);
      else visible.add(year);
    });

    const sources: DatedSource[] = [];
    if (published !== null) sources.push({ name: 'schema datePublished', year: published });
    for (const year of visible) sources.push({ name: 'time datetime', year });
    const urlYear = yearInPath(context.url);
    if (urlYear !== null) sources.push({ name: 'URL path', year: urlYear });

    const distinct = new Set(sources.map((source) => source.year));
    const conflicts: string[] = [];

    if (published !== null && visible.size > 0 && !visible.has(published) && ![...visible].some((year) => modified.has(year))) {
      conflicts.push(
        `schema datePublished ${published} is not among visible time years ${[...visible].join(', ')}`
      );
    }
    if (published !== null && urlYear !== null && published !== urlYear && !isIssue) {
      conflicts.push(`schema datePublished ${published} disagrees with URL year ${urlYear}`);
    }
    if (urlYear !== null && visible.size > 0 && !visible.has(urlYear)) {
      conflicts.push(`URL year ${urlYear} is not among visible time years ${[...visible].join(', ')}`);
    }

    if (conflicts.length === 0) {
      return pass(
        'content-date-agreement',
        distinct.size === 0
          ? 'No published-date sources to compare'
          : 'Published date sources agree',
        { sources }
      );
    }

    return warn('content-date-agreement', conflicts.join('; '), {
      sources,
      recommendation:
        'Make datePublished, the visible time element, and the year in the URL the same published year. Keep dateModified separate.',
    });
  },
});
