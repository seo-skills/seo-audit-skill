import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { readsAsArticle } from '../content/page-kind.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { LINE_MAX, underTitle } from './page-elements.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';

/** The day a person was born or an event is held is no publication date */
const OTHER_DATE = /born|birth|death|died|event|due|expir|deadline|(?:start|end)[-_]?date|delivery/i;

/** A date in figures, or with the month in words before or after the day, in any script */
const VISIBLE_DATE = new RegExp(
  [
    /\d{1,4}[-/]\d{1,2}[-/]\d{1,4}/.source,
    /\d{1,2}\.\s?\d{1,2}\.\s?\d{4}/.source,
    /[\p{L}\p{N}_]+\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}/u.source,
    // "31 May 2022", "31. Mai 2022", "31 de mayo de 2022", "31 مايو - أيار 2022"
    /\d{1,2}(?:\.|st|nd|rd|th)?\s+(?:de\s+)?\p{L}+\.?(?:\s*[-/]\s*\p{L}+)?\s+(?:de\s+)?\d{4}/u.source,
  ].join('|'),
  'iu'
);

/** The months by name, long and short, in the languages of `local-phrases.ts` that write them in Latin letters */
const MONTHS = ['en', 'tr', 'de', 'fr', 'es', 'it', 'nl', 'pt'].flatMap((language) =>
  (['long', 'short'] as const).flatMap((month) => {
    const format = new Intl.DateTimeFormat(language, { month, timeZone: 'UTC' });
    return Array.from({ length: 12 }, (_, index) => format.format(Date.UTC(2020, index, 15)).replace('.', ''));
  })
);

/** "May 2012": enough beside a title. In a text it may be about anything */
const MONTH_AND_YEAR = new RegExp(`(?<!\\p{L})(?:${[...new Set(MONTHS)].join('|')})\\.?\\s+(?:19|20)\\d{2}(?!\\d)`, 'iu');

/** How many elements before the H1 may hold the date a page prints above its title */
const ABOVE_H1 = 3;

/** The date a reader sees with the title, in no form that says to a machine what it is */
function dateBesideTitle($: CheerioAPI): string | null {
  const all = $('body *').toArray();
  const above = $('h1').toArray().flatMap((h1) => {
    const at = all.indexOf(h1);
    return all.slice(Math.max(0, at - ABOVE_H1), at);
  });
  const isOther = (el: AnyNode): boolean => $(el).closest('a').length > 0 || [el, ...$(el).parents().slice(0, 2).toArray()].some((box) => OTHER_DATE.test($(box).attr('class') ?? ''));
  for (const el of [...above, ...underTitle($, true)]) {
    const own = (el as Element).children.filter((child) => child.type === 'text').map((child) => $(child).text()).join(' ').replace(/\s+/g, ' ').trim();
    if (own.length >= LINE_MAX || isOther(el)) continue;
    const date = VISIBLE_DATE.exec(own)?.[0] ?? MONTH_AND_YEAR.exec(own)?.[0];
    if (date) return date;
  }
  return null;
}

const DUBLIN_CORE_DATE = /^dc(?:terms)?\.(?:date(?:\.?(?:issued|modified|created|published))?|issued|modified|created)$/i;

const DAY = 86_400_000;

/**
 * Whether a Last-Modified header is only the time the page was put together: a
 * site that builds or caches its pages on request answers with the last hour.
 */
function isTimeOfAnswer(lastModified: string, answered: string | undefined, now: number): boolean {
  const modified = Date.parse(lastModified);
  const at = Date.parse(answered ?? '');
  return Number.isNaN(modified) || (Number.isNaN(at) ? now : at) - modified < DAY;
}

/**
 * Rule: Check for content date signals (E-E-A-T)
 *
 * Checks for:
 * - Schema.org datePublished/dateModified in JSON-LD
 * - <time> element with datetime attribute
 * - article:published_time / article:modified_time meta tags
 * - Dublin Core dates in meta tags
 * - A date shown beside the title, which is a finding of its own: readers see it, machines must guess
 * - Last-Modified HTTP header, where it is more than a day older than the answer
 */
export const contentDatesRule = defineRule({
  id: 'eeat-content-dates',
  name: 'Content Dates',
  description: 'Checks that content shows when it was published and last updated',
  category: 'eeat',
  weight: 8,
  run: async (context: AuditContext) => {
    const { $, headers } = context;
    const signals: { type: string; value: string }[] = [];

    // 1. Check for Schema.org dates in JSON-LD
    const jsonLdScripts = $('script[type="application/ld+json"]');

    jsonLdScripts.each((_, el) => {
      try {
        const content = $(el).html();
        if (content) {
          const data = JSON.parse(content);

          const checkDates = (obj: unknown): void => {
            if (!obj || typeof obj !== 'object') return;
            const record = obj as Record<string, unknown>;

            if (record.datePublished && typeof record.datePublished === 'string') {
              signals.push({ type: 'Schema.org datePublished', value: record.datePublished });
            }
            if (record.dateModified && typeof record.dateModified === 'string') {
              signals.push({ type: 'Schema.org dateModified', value: record.dateModified });
            }

            // Check @graph array
            if (Array.isArray(record['@graph'])) {
              for (const item of record['@graph']) {
                checkDates(item);
              }
            }
          };

          for (const item of [data].flat()) checkDates(item);
        }
      } catch {
        // Invalid JSON, skip
      }
    });

    // 2. Check for <time> elements with datetime
    const timeElements = $('time[datetime]');
    timeElements.each((_, el) => {
      const datetime = $(el).attr('datetime');
      if (datetime) {
        signals.push({ type: 'HTML time element', value: datetime });
      }
    });

    // 3. Check for Open Graph article dates
    const ogPublished = $('meta[property="article:published_time" i]').attr('content');
    if (ogPublished) {
      signals.push({ type: 'article:published_time', value: ogPublished });
    }

    const ogModified = $('meta[property="article:modified_time" i]').attr('content');
    if (ogModified) {
      signals.push({ type: 'article:modified_time', value: ogModified });
    }

    // Dublin Core, as governments and libraries state their dates: dcterms.modified, DC.date.issued
    $('meta[name^="dc" i][content]').each((_, el) => {
      const name = $(el).attr('name') ?? '';
      const value = $(el).attr('content')?.trim() ?? '';
      if (DUBLIN_CORE_DATE.test(name) && /\d{4}/.test(value)) signals.push({ type: name, value });
    });

    // 4. Check for Last-Modified header
    const lastModified = headers['last-modified'] || headers['Last-Modified'];
    if (lastModified && !isTimeOfAnswer(lastModified, headers['date'] || headers['Date'], context.now ?? Date.now())) {
      signals.push({ type: 'Last-Modified header', value: lastModified });
    }

    // 5. Check for common date patterns in page content
    const dateClasses = ['.published', '.date', '.post-date', '.entry-date', '[class*="date"]'];
    for (const selector of dateClasses) {
      const element = $(selector).filter((_, el) => !OTHER_DATE.test($(el).attr('class') ?? '')).first();
      if (element.length > 0) {
        const text = element.text().replace(/\s+/g, ' ').trim();
        // Basic date pattern check (avoid false positives)
        if (text && text.length < 50 && VISIBLE_DATE.test(text)) {
          signals.push({ type: `Visible date (${selector})`, value: text });
          break;
        }
      }
    }

    if (signals.length > 0) {
      // Deduplicate by type
      const uniqueSignals = signals.filter(
        (signal, index, arr) => arr.findIndex((s) => s.type === signal.type) === index
      );

      return pass(
        'eeat-content-dates',
        `Content date signals found (${uniqueSignals.length} type${uniqueSignals.length > 1 ? 's' : ''})`,
        {
          signals: uniqueSignals,
          recommendation: 'Update dateModified when making significant content changes',
        }
      );
    }

    if (!readsAsArticle($, finalUrlOf(context))) {
      return notMeasured('eeat-content-dates', 'Not an article, so it needs no publication date', undefined, 'not-applicable');
    }

    const visible = dateBesideTitle($);
    if (visible) {
      return warn('eeat-content-dates', `The page shows a date beside its title ("${visible}"), but in no form that search engines read for certain`, {
        signals: [],
        visibleDate: visible,
        recommendation: 'State the same date as datePublished in Article markup, or in the datetime attribute of a <time> element',
        impact: 'A search engine has to guess which date on the page is the publication date, and may show another one or none',
      });
    }

    return warn('eeat-content-dates', 'No content date signals found', {
      signals: [],
      recommendation:
        'Add datePublished and dateModified to Article schema, or use <time> elements with datetime attributes',
      impact:
        'Search engines use date signals to assess content freshness, which can affect rankings for time-sensitive queries',
    });
  },
});
