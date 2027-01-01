/** The date a reader sees with a page's title, in no form that says to a machine what it is. */
import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { LINE_MAX, underTitle } from './page-elements.js';

/** The day a person was born or an event is held is no publication date */
export const OTHER_DATE = /born|birth|death|died|event|due|expir|deadline|(?:start|end)[-_]?date|delivery/i;

/** A date in figures, or with the month in words before or after the day, in any script */
export const VISIBLE_DATE = new RegExp(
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

/** "2020 August 10". Only with a month's name: "2020 people 12" is none */
const YEAR_FIRST = new RegExp(`(?<!\\d)(?:19|20)\\d{2}\\s+(?:${[...new Set(MONTHS)].join('|')})\\.?\\s+\\d{1,2}(?!\\d)`, 'iu');

/** How many elements before the H1 may hold the date a page prints above its title */
const ABOVE_H1 = 3;

/** The date a reader sees with the title, in no form that says to a machine what it is */
export function dateBesideTitle($: CheerioAPI): string | null {
  const all = $('body *').toArray();
  const above = $('h1').toArray().flatMap((h1) => {
    const at = all.indexOf(h1);
    return all.slice(Math.max(0, at - ABOVE_H1), at);
  });
  const isOther = (el: AnyNode): boolean => $(el).closest('a').length > 0 || [el, ...$(el).parents().slice(0, 2).toArray()].some((box) => OTHER_DATE.test($(box).attr('class') ?? ''));
  for (const el of [...above, ...underTitle($, true)]) {
    const own = (el as Element).children.filter((child) => child.type === 'text').map((child) => $(child).text()).join(' ').replace(/\s+/g, ' ').trim();
    if (own.length >= LINE_MAX || isOther(el)) continue;
    const date = VISIBLE_DATE.exec(own)?.[0] ?? YEAR_FIRST.exec(own)?.[0] ?? MONTH_AND_YEAR.exec(own)?.[0];
    if (date) return date;
  }
  return null;
}
