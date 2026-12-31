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

/**
 * A Google Analytics 4 ID: ten random letters and digits. `G-III` is too short
 * and `G-TIMELESS` has no digit: names of products. One ID in twenty-five has no
 * digit either, and is known by its place: the whole of a string, or an `id=`.
 */
export const GA4_ID = String.raw`(?<![\p{L}\p{N}_-])G-(?:(?=[A-Z]*\d)[A-Z0-9]{8,}|(?<=(?:\bid=|["'])G-)(?!X{10})[A-Z]{10}(?=["'\\&]|$))(?![\p{L}\p{N}_-])`;

/** An address written in the page's text, repeated in a script as markup: a code sample */
const SHOWN_ADDRESS = /&(?:quot|apos|#0*3[49]);(?:https?:)?\/\/[^\s&"'<]*/gi;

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
  return parts.join('\n').replace(SHOWN_ADDRESS, '');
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

/** `ga('require', 'GTM-…')` loads an experiment of Google Optimize, which closed in 2023; the ID is no container */
const OPTIMIZE = /\bga\s*\(\s*['"](?:[\w-]+\.)?require['"]\s*,\s*['"](GTM-[A-Z0-9]+)['"]/g;

/** Whether the page loads an ID as a container: by its address, or by the call at the end of Google's snippet */
const loadsContainer = (code: string, id: string): boolean =>
  new RegExp(String.raw`(?:gtm\.js|ns\.html)\?(?:[^\s"'<>]*&(?:amp;)?)?id=${id}\b|['"]script['"]\s*,\s*['"][\w$]+['"]\s*,\s*['"]${id}['"]`).test(code);

/** The IDs that the page's code names as an experiment of Google Optimize and never loads as a container */
export function optimizeIds(code: string): string[] {
  return [...code.matchAll(OPTIMIZE)].map(([, id]) => id!).filter((id) => !loadsContainer(code, id));
}
