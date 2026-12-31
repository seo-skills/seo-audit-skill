/**
 * What to do about a finding of a check that finds more than one kind of
 * thing. Its general text (`fix-suggestions.ts`) speaks of all of them, and
 * its headline of the first: "Replace BMP/TIFF images" stood over a page whose
 * one finding was a large WebP file.
 *
 * The kind is read from the details the check stored, so audits stored before
 * have the right text too. Pure and small: `ui/` imports it as well.
 *
 * A check that gives advice of its own (`own-advice.ts`) has a kind here where
 * its general headline would say the opposite of that advice. The issue is then
 * called by the kind; and pages whose advice differs in an address alone share
 * the kind's text, which names none.
 */
import { adviceText, ownAdvice } from './own-advice.js';

/** A finding, of one page or of a check over a crawl */
export interface KindedFinding {
  ruleId: string;
  message?: string;
  details?: Record<string, unknown> | null;
  /** Pages it failed and warned on: with both there are findings of more kinds than the one shown */
  failedPages?: number;
  warnedPages?: number;
  /** The same two, as a report's finding holds them: there only when it has both */
  split?: { failed: number; warned: number } | undefined;
  /** Set when the check gave its pages different advice, so that of `details` is one page's */
  adviceDiffers?: AdviceDiffers | undefined;
}

/**
 * Why the advice in a finding's details is not what to do about it: over its
 * pages the advice differs in what it names, or in what there is to do; or the
 * audit is `older` than the advice we stand by.
 */
export type AdviceDiffers = 'address' | 'kind' | 'older';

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

/** Kinds told by how the check's own advice begins */
const byAdvice =
  (...kinds: ReadonlyArray<readonly [start: string, text: string]>) =>
  (details: Details): string | null => {
    const advice = adviceText(details);
    return kinds.find(([start]) => advice.startsWith(start))?.[1] ?? null;
  };

const KINDS: Record<string, (details: Details, message: string) => string | null> = {
  'a11y-identical-links-purpose': byAdvice(['Keep the text and correct the address', "Correct the address of the link; it leads to another language's version of the page"]),
  'content-duplicate-h1': byAdvice(
    ['These addresses show one page', 'Redirect the addresses that show this one page to one of them, or name it as the canonical of the others; the H1 can stay'],
    ['This page has another H1', "Keep as H1 only the one that says what the page is about; write what the pages share, such as the site's name in a logo, in another element"],
    ['The other pages are in another language', 'Link the language versions of the page with hreflang; where the H1 was left untranslated, translate it']
  ),
  'content-duplicate-near': byAdvice(['This page says it is in', 'Translate the page that is not in its language; where both are meant to read the same, link them with hreflang or a canonical']),
  'core-title-unique': byAdvice(
    ['These addresses hold the same page', 'Redirect the addresses that hold this same page to one of them, or name that one as the canonical of each'],
    ['These pages are in other languages', 'Name the language versions of the page in hreflang; give a page that is not one of them a title of its own']
  ),
  'crawl-hreflang-reciprocity': (d) =>
    // With targets that do not redirect among them, the general text says both
    adviceText(d).includes('For the targets that do not redirect')
      ? null
      : byAdvice(
          ['Use one address for the', 'Use one address for each language version; put the address the page is served at in the whole hreflang set, or serve and canonicalise it at the address the set names'],
          ['Correct the annotation on this page', 'Correct the hreflang annotation on this page; give each language the address its own translation has now, or remove the tag when there is none']
        )(d),
  'crawl-indexable-not-in-sitemap': byAdvice(['The same content is at', 'Choose one address for this content; redirect or canonicalise the other to it, and list only that one in the XML sitemap']),
  'crawl-sitemap-in-robotstxt': byAdvice(['No sitemap was found', 'Create an XML sitemap; then name it in robots.txt with a Sitemap: line']),
  'i18n-hreflang-to-redirect': (d) =>
    // Other targets may need the final address: the general text says both
    adviceText(d).includes('Update the other URLs') ? null : byAdvice(['Do not write the final address', 'Let each language version answer at its own address, without sending visitors on by country or language; if a version is gone, remove its annotation'])(d),
  'links-broken-internal': byAdvice(['A server error is the fault of the page', 'Repair the page behind the link; a server error is not the fault of the link']),
  'links-orphan-pages': byAdvice(['Do not add links to this address', 'Redirect this address to the linked one, or name that one in its canonical; list only that one in the sitemap']),
  'links-redirect-chains': byAdvice(
    ['Find the page the link means', 'Find the page the link means, or remove the link; an address that redirects to the home page has often lost its page or is mistyped'],
    ['Fix the redirect so', 'Fix the redirect so it ends on a page, or point the links at the page they should reach']
  ),
  'schema-breadcrumb': byAdvice(['In the BreadcrumbList JSON-LD', 'Complete the items of the BreadcrumbList; number them from 1, and give each a name and the address of its page']),
  'technical-consent-mode': byAdvice(['Remove the Universal Analytics code', 'Remove the Universal Analytics code; if you still need the numbers, set up Google Analytics 4 with a consent default before its tag loads']),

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
export function fixForKind({ ruleId, message = '', details, failedPages, warnedPages, split, adviceDiffers }: KindedFinding): string | null {
  if (!details || split || (failedPages && warnedPages) || adviceDiffers === 'kind') return null;
  return KINDS[ruleId]?.(details, message) ?? null;
}

/** Whether the advice in the details is not the finding's. What the image checks say was printed before 9.1 as well, and still holds */
export const givesWay = ({ ruleId, adviceDiffers }: KindedFinding): boolean => adviceDiffers !== undefined && !(adviceDiffers === 'older' && ruleId.startsWith('images-'));

/**
 * What to do about this very finding: the check's own advice, else the text for
 * its kind; null where only the general text fits. A finding over many pages has
 * the check's own advice only when it gave the same on each of them.
 */
export function fixForFinding(finding: KindedFinding): string | null {
  return (givesWay(finding) ? null : ownAdvice(finding)) ?? fixForKind(finding);
}

/** How the advice of one check differs over the pages it was given on; undefined where it is one advice, or there is none */
export function adviceSpread(ruleId: string, pages: Iterable<Record<string, unknown> | null | undefined>): AdviceDiffers | undefined {
  // Pages with the same text are one entry, so a long crawl costs no more than its different texts
  const texts = new Map<string, string | null>();
  const kinds = new Set<string | null>();
  for (const details of pages) {
    const key = adviceText(details);
    if (texts.has(key)) continue;
    texts.set(key, ownAdvice({ ruleId, details }));
    kinds.add(KINDS[ruleId]?.({ recommendation: key }, '') ?? null);
  }
  if (new Set(texts.values()).size <= 1) return undefined;
  return kinds.size === 1 && !kinds.has(null) ? 'address' : 'kind';
}

/** The same as `fixForFinding` for a whole audit, from the results of one check: null where its pages differ in what to do */
export function fixForAudit(results: ReadonlyArray<KindedFinding & { status: string }>): string | null {
  const found = results.filter(({ status }) => status === 'fail' || status === 'warn');
  if (found.length === 0) return null;
  const adviceDiffers = adviceSpread(found[0]!.ruleId, found.map(({ details }) => details)) ?? found.find((one) => one.adviceDiffers)?.adviceDiffers;
  const own = givesWay({ ruleId: found[0]!.ruleId, adviceDiffers }) ? null : ownAdvice(found[0]!);
  if (own) return own;
  const texts = new Set(found.map((one) => fixForKind({ ...one, adviceDiffers })));
  return texts.size === 1 && new Set(found.map(({ status }) => status)).size === 1 ? [...texts][0]! : null;
}
