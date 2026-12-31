/**
 * What to do about a finding of a check that finds more than one kind of
 * thing. Its general text (`fix-suggestions.ts`) speaks of all of them, and
 * its headline of the first: "Replace BMP/TIFF images" stood over a page whose
 * one finding was a large WebP file.
 *
 * The kind is read from the details the check stored, so audits stored before
 * have the right text too. Pure and small: `ui/` imports it as well.
 */

/** A finding, of one page or of a check over a crawl */
export interface KindedFinding {
  ruleId: string;
  message?: string;
  details?: Record<string, unknown> | null;
  /** Pages it failed and warned on: with both there are findings of more kinds than the one shown */
  failedPages?: number;
  warnedPages?: number;
}

type Details = Record<string, unknown>;
const number = (value: unknown): number => (typeof value === 'number' ? value : 0);
const list = (value: unknown): Details[] => (Array.isArray(value) ? (value as Details[]) : []);
const inside = (value: unknown): Details => (value !== null && typeof value === 'object' ? (value as Details) : {});

/** Of inline script a page may have, as `perf-js-file-size` judges it */
const INLINE_JS = 50 * 1024;
/** Of all a page may download, as `perf-download-weight` judges it */
const DOWNLOAD = 4000 * 1024;
/** Under this share of scripts and styles in the HTML, `perf-page-weight` says its length is what weighs */
const LONG_PAGE_SHARE = 0.2;

const LCP_PARTS: Record<string, string> = {
  ttfb: 'Answer the page request faster: cache the page, serve it from a CDN near your visitors, and save redirects before it',
  loadDelay: 'Let the browser find the LCP image sooner: put it in the HTML as an <img> or preload it, and never lazy-load it',
  loadTime: 'Make the LCP image quicker to download: resize it to the size it is shown at, compress it, and serve it from a CDN',
  renderDelay: 'Show the LCP element as soon as it is there: remove render-blocking CSS and scripts, and do not hide it until a script has run',
};

const KINDS: Record<string, (details: Details, message: string) => string | null> = {
  // With a BMP or TIFF among them the general text says both
  'perf-image-encoding': (d) =>
    number(d['legacyCount']) === 0 && number(d['oversizedCount']) > 0
      ? 'Compress the images transferred at over 100KB; resize each to the size it is shown at, and send WebP or AVIF where that is smaller'
      : null,

  'perf-font-loading': (d, message) => {
    const google = message.includes('missing display=swap');
    const css = number(d['fontFacesWithoutDisplay']) > 0;
    const preload = list(d['preloadedFonts']).length === 0 && number(d['totalFontLinks']) > 0;
    const many = message.includes('consider reducing');
    if (google && css) return 'Show text before its font has loaded; add display=swap to the Google Fonts URL and font-display: swap to @font-face';
    if (google) return 'Add display=swap to the Google Fonts URL, so text shows before its font has loaded';
    if (css) return 'Add font-display: swap to each @font-face, so text shows before its font has loaded';
    if (preload) return `Preload the font the first screen needs with <link rel="preload" as="font" crossorigin>${many ? '; remove the @font-face rules the site does not use' : ''}`;
    return many ? 'Remove the @font-face rules the site does not use; fewer families, weights and styles leave less CSS to read' : null;
  },

  'perf-render-blocking': (d) => {
    if (list(d['blockingScripts']).some((script) => script['inHead'] === true)) return null;
    if (list(d['largeInlineScripts']).length > 0) return 'Move large inline scripts out of the head; the browser runs them before it draws anything. Keep there only what has to run first';
    return list(d['potentiallyBlockingCss']).length > 0
      ? 'Load fewer stylesheets in the head; inline what the first screen needs, join the rest into a few files, and give one that is for print or some widths a media attribute'
      : null;
  },

  'perf-dom-size': (d) => {
    const stats = inside(d['rendered'] ?? d);
    const limits = inside(d['thresholds']);
    const over = (value: unknown, of: string) => number(value) > (number(inside(limits[of])['good']) || Number.POSITIVE_INFINITY);
    if (over(stats['totalNodes'], 'nodes')) return null;
    const children = over(inside(stats['widestLaidOut'])['children'] ?? stats['maxChildren'], 'children');
    if (over(stats['maxDepth'], 'depth')) return `Nest elements less deeply; remove wrappers that hold a single element${children ? ', and draw a long list in parts' : ''}`;
    return children ? 'Shorten the element with too many children; split a long list over pages, or draw only the part on the screen' : null;
  },

  'perf-page-weight': (d, message) =>
    number(d['htmlBytes']) > 0 && typeof d['inlineBytes'] === 'number' && d['inlineBytes'] < number(d['htmlBytes']) * LONG_PAGE_SHARE && !message.includes('most of it is')
      ? 'Split a very long page, or load the rest of a long list when it is asked for'
      : null,

  'perf-js-file-size': (d) =>
    number(d['pageDataBytes']) > 0 && number(d['totalBytes']) - number(d['pageDataBytes']) <= INLINE_JS
      ? 'Send less data with the page; pass fewer fields to client components and return fewer from loaders. This data cannot move into a file'
      : null,

  'perf-download-weight': (d) => {
    const heavy = number(d['transferBytes']) > DOWNLOAD;
    const files = list(d['oversized']).length > 0;
    if (heavy === files) return null;
    return heavy
      ? 'Cut what the page downloads: compress and resize images, and split or drop unused JavaScript'
      : 'Keep the HTML and each script or stylesheet under 2 MB decoded; Googlebot reads no further. Split or drop what the page does not use';
  },

  'perf-lcp-subparts': (d) => LCP_PARTS[String(d['largest'])] ?? null,

  'perf-lcp-hints': (d) => {
    if (d['measured'] !== true) return 'Remove loading="lazy" from the image the page preloads; it is fetched early and drawn late';
    const preload = 'Preload the LCP image with <link rel="preload" as="image" fetchpriority="high">';
    if (d['inInitialHtml'] === false && d['preloaded'] === false) {
      return d['inInitialCss'] === true ? `${preload}; it is a CSS background, which the browser finds late` : 'Put the LCP image in the HTML as an <img>, or preload it; give it fetchpriority="high"';
    }
    if (d['tag'] !== 'img') return `${preload}; its element takes no fetchpriority of its own`;
    return d['placeholderFor'] === undefined ? 'Add fetchpriority="high" to the LCP image' : 'Put the LCP image itself in src or srcset, not a placeholder; give it fetchpriority="high"';
  },

  // An empty <picture> has no image to fall back to
  'images-picture-element': (d) =>
    String(d['suggestion'] ?? '').startsWith('They hold no image') ? 'Use a <div> or <figure> for content that is not an image; a <picture> is for one image' : null,
};

/** The checks with a text for each kind of finding */
export const RULES_WITH_KINDS: readonly string[] = Object.keys(KINDS);

/** The text for this kind of finding; null where the check's general one fits */
export function fixForKind({ ruleId, message = '', details, failedPages, warnedPages }: KindedFinding): string | null {
  if (!details || (failedPages && warnedPages)) return null;
  return KINDS[ruleId]?.(details, message) ?? null;
}

/** The same for a whole audit, from the results of one check: null where its pages differ in status or in kind */
export function fixForAudit(results: ReadonlyArray<KindedFinding & { status: string }>): string | null {
  const found = results.filter(({ status }) => status === 'fail' || status === 'warn');
  const texts = new Set(found.map(fixForKind));
  return texts.size === 1 && new Set(found.map(({ status }) => status)).size === 1 ? [...texts][0]! : null;
}
