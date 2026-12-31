/**
 * Three small facts a page or its response states, kept with the page so the
 * reports can count them: the languages it names, the day it says it was last
 * changed, and how its HTML was compressed.
 */
import type { CheerioAPI } from 'cheerio';
import { extractJsonLdScripts, extractTypedItems } from '../rules/schema/utils.js';
import { linkHeaderLinks } from './indexability.js';

/**
 * The hreflang codes of a page, from its HTML and its `Link` header: `de, en-gb`.
 * Lower case, because case has no meaning in them. Empty when it has none.
 */
export function hreflangCodesOf($: CheerioAPI, headers: Record<string, string>): string {
  const codes = new Set<string>();
  // A list is written with commas, so a code cannot hold one
  const add = (code: string | undefined) => {
    const written = (code ?? '').replace(/[\s,]+/g, ' ').trim().toLowerCase();
    if (written && written.length < 60) codes.add(written);
  };
  $('link[rel="alternate"][hreflang]').each((_, el) => {
    if ($(el).attr('href')) add($(el).attr('hreflang'));
  });
  for (const { params } of linkHeaderLinks(headers['link'])) {
    if ((params['rel'] ?? '').toLowerCase().split(/\s+/).includes('alternate')) add(params['hreflang']);
  }
  return [...codes].sort().join(', ');
}

/** The day of an ISO date as it is written, or null for what is none */
function dayOf(value: unknown): string | null {
  const day = typeof value === 'string' ? /^\s*(\d{4}-\d{2}-\d{2})(?!\d)/.exec(value)?.[1] : undefined;
  if (!day) return null;
  const read = new Date(`${day}T00:00:00Z`);
  // 2026-02-31 is no day
  return !Number.isNaN(read.getTime()) && read.toISOString().startsWith(day) ? day : null;
}

/** Where an item may stand and still be the page itself: a comment, a review or an entry of a list has a date of its own */
const THE_PAGE = new Set(['mainEntity', 'mainEntityOfPage']);
const OTHERS = '[itemprop~="comment"], [itemprop~="review"], [itemprop~="itemListElement"]';

/**
 * The day a page says it was last changed (`2026-05-01`): `dateModified` in its
 * JSON-LD, then its meta tags, then its microdata. Empty when it says none.
 * The `Last-Modified` header is not read: many servers send the time of the
 * request there.
 */
export function modifiedDayOf($: CheerioAPI): string {
  for (const script of extractJsonLdScripts($)) {
    for (const { data, within } of extractTypedItems(script)) {
      const day = within && !THE_PAGE.has(within.key) ? null : dayOf(data['dateModified']);
      if (day) return day;
    }
  }
  for (const name of ['article:modified_time', 'og:updated_time']) {
    const day = dayOf($(`meta[property="${name}" i], meta[name="${name}" i]`).first().attr('content'));
    if (day) return day;
  }
  for (const el of $('[itemprop~="dateModified"]').toArray()) {
    if ($(el).closest(OTHERS).length > 0) continue;
    const day = dayOf($(el).attr('datetime') ?? $(el).attr('content') ?? $(el).text());
    if (day) return day;
  }
  return '';
}

/** How the HTML came compressed */
export type HtmlCompression = 'br' | 'gzip' | 'zstd' | 'deflate' | 'other' | 'none';

const CODINGS: Record<string, HtmlCompression> = { br: 'br', gzip: 'gzip', 'x-gzip': 'gzip', zstd: 'zstd', deflate: 'deflate' };

/** Read from `Content-Encoding`. Of several codings the first known one is named, as `perf-text-compression` does. */
export function compressionOf(headers: Record<string, string>): HtmlCompression {
  const codings = (headers['content-encoding'] ?? '').toLowerCase().split(',').map((coding) => coding.trim()).filter((coding) => coding && coding !== 'identity');
  if (codings.length === 0) return 'none';
  const known = codings.find((coding) => Object.hasOwn(CODINGS, coding));
  return known ? CODINGS[known]! : 'other';
}
