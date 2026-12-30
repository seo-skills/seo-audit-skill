import type { CheerioAPI } from 'cheerio';
import type { AuditContext } from '../../types.js';

/**
 * Addresses of the Google tag scripts in the rendered page. A site that adds
 * its tag from its own bundle has none in the HTML it serves; the browser's
 * DOM holds the `<script src>` the bundle wrote.
 */
export function renderedGoogleTags(context: AuditContext): string[] {
  const { rendered$ } = context;
  if (!rendered$) return [];
  return rendered$('script[src*="googletagmanager.com/"]')
    .toArray()
    .map((el) => rendered$(el).attr('src') ?? '');
}

/** Data blocks, which a browser does not run: JSON-LD, `__NEXT_DATA__` */
const JSON_TYPE = /^\s*application\/(?:[\w.-]+\+)?json\b/i;
/** The page's own content, streamed to the framework's script a push at a time */
const NEXT_DATA = /^\s*\(?\s*(?:self|window)\.__next_f\b/;

/**
 * The parts of the served page that can load or call a tag: scripts, files
 * preloaded as scripts, frames (Tag Manager's `<noscript>` one too) and event
 * handlers. A `dns-prefetch` or `preconnect` hint, a link and the page's text
 * load nothing, whatever address they name.
 *
 * With `calledOnly`, without the scripts that only hold page data: a code
 * sample in an article (`gtag('event', …)`) is repeated there and calls nothing.
 */
export function tagCode($: CheerioAPI, { calledOnly = false }: { calledOnly?: boolean } = {}): string {
  const parts: string[] = [];
  $('script, noscript, iframe, link[as="script"], link[rel="modulepreload"]').each((_, el) => {
    if (calledOnly && (JSON_TYPE.test($(el).attr('type') ?? '') || NEXT_DATA.test($(el).html() ?? ''))) return;
    parts.push($(el).attr('src') ?? '', $(el).attr('href') ?? '', $(el).attr('data-src') ?? '', el.name === 'iframe' ? '' : ($(el).html() ?? ''));
  });
  $('*').each((_, el) => {
    if (!('attribs' in el)) return;
    for (const [name, value] of Object.entries(el.attribs)) if (/^on[a-z]+$/.test(name)) parts.push(value);
  });
  return parts.join('\n');
}

/**
 * Tag IDs written as the whole value of a `data-` attribute, where the site's
 * own script reads them: `<html data-gtm-container-id="GTM-MW3R8V">`.
 */
export function tagIdsInData($: CheerioAPI): string[] {
  const ids = new Set<string>();
  $('*').each((_, el) => {
    if (!('attribs' in el)) return;
    for (const [name, value] of Object.entries(el.attribs)) {
      if (name.startsWith('data-') && /^(?:GTM-[A-Z0-9]{4,}|G-[A-Z0-9]{10}|UA-\d+-\d+)$/.test(value.trim())) ids.add(value.trim());
    }
  });
  return [...ids];
}
