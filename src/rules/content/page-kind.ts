import type { CheerioAPI } from 'cheerio';
import { extractJsonLdScripts } from '../schema/utils.js';

export type PageKind = 'article' | 'product' | 'other';

const ARTICLE = new Set(['Article', 'NewsArticle', 'BlogPosting', 'TechArticle', 'ScholarlyArticle']);
const PRODUCT = new Set(['Product']);

/**
 * Coarse kind for comparing a page with others like it.
 * Schema type wins. The path is only a fallback.
 */
export function pageKindFrom(types: string[], url: string): PageKind {
  if (types.some((type) => ARTICLE.has(type))) return 'article';
  if (types.some((type) => PRODUCT.has(type))) return 'product';
  try {
    const path = new URL(url).pathname.toLowerCase();
    if (/\/(blog|news|articles|posts)(\/|$)/.test(path)) return 'article';
    if (/\/(product|products|shop)(\/|$)/.test(path)) return 'product';
  } catch {
    // A URL that does not parse stays "other".
  }
  return 'other';
}

/** Sections and listings that live under an article path without being articles */
const LISTING_SEGMENT = /^(?:category|categories|tag|tags|topic|topics|author|authors|page|search|archive|archives|\d{1,4})$/i;

/**
 * Whether this page is itself an article: its own JSON-LD (not a list it
 * carries) or `og:type` says so, or its URL is an entry inside a blog or news
 * section. Bylines, dates and editorial policies are asked of articles; a
 * homepage, a pricing page or the blog's index has no author to name.
 */
export function isArticlePage($: CheerioAPI, url: string): boolean {
  for (const script of extractJsonLdScripts($)) {
    const top = Array.isArray(script) ? script : [script];
    const nodes = top.flatMap((node) => {
      const graph = (node as Record<string, unknown> | null)?.['@graph'];
      return Array.isArray(graph) ? [node, ...graph] : [node];
    });
    for (const node of nodes) {
      const type = (node as Record<string, unknown> | null)?.['@type'];
      if ((Array.isArray(type) ? type : [type]).some((t) => typeof t === 'string' && ARTICLE.has(t))) return true;
    }
  }
  // WordPress SEO plugins write og:type "article" on every page, a landing page
  // too, and the publication time only on posts
  if (
    $('meta[property="og:type" i]').first().attr('content')?.trim().toLowerCase() === 'article' &&
    $('meta[property="article:published_time" i]').length > 0
  ) {
    return true;
  }
  try {
    const segments = new URL(url).pathname.split('/').filter(Boolean);
    const section = segments.findIndex((segment) => /^(?:blog|news|articles|posts)$/i.test(segment));
    const rest = section === -1 ? [] : segments.slice(section + 1);
    return rest.length > 0 && !rest.some((segment) => LISTING_SEGMENT.test(segment));
  } catch {
    return false;
  }
}

/** `/`, or the front page of one language or region: `/de`, `/pt-br/` */
export function isHomepageUrl(url: string): boolean {
  try {
    return /^\/(?:[a-z]{2}(?:[-_][a-z]{2,4})?\/?)?$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}
