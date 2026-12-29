/**
 * The page measurement collector: Core Web Vitals and their causes.
 *
 * Two scripts, shared by both render engines. `vitalsInitScript()` is
 * installed before the page loads (Playwright's `addInitScript`; the desktop
 * app's DevTools `Page.addScriptToEvaluateOnNewDocument`), because LCP,
 * layout shifts and image loads happen during the load and an observer added
 * afterwards sees only what the buffer still holds. `VITALS_READ_SCRIPT` is
 * evaluated once the page has settled and returns plain JSON.
 *
 * Each LCP candidate is described when the browser reports it, inside the
 * page: tag, `loading`, `fetchpriority` and `currentSrc`. A selector resolved
 * later against the HTML misses elements a script inserted, and the static
 * HTML is the wrong document to read a rendered element's attributes from.
 * The collector keeps its own record of the candidates rather than reading
 * web-vitals' attribution: web-vitals reports a candidate only when the LCP
 * time changes, so an image painted in the same frame as an earlier heading
 * would be left described as the heading.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { DESCRIBE_ELEMENT } from './describe.js';

/** Where the collector keeps what it has seen, on the page's window */
const STORE = '__seomatorVitals';

/** Images whose load time is kept; a gallery page can load thousands */
export const MAX_IMAGE_LOADS = 500;

/** Images before the largest shift's first moved element that are reported */
export const MAX_PRECEDING_IMAGES = 10;

/** LCP candidates kept; each is larger than the last, so a page has few */
const MAX_LCP_CANDIDATES = 50;

/** Resource timings kept for the LCP sub-parts, the first one per URL */
export const MAX_RESOURCE_TIMINGS = 2000;

/**
 * Image URLs are cut to this many characters, marked with "…": a data: URI
 * to its start, which names the type, any other URL to the length browsers
 * and servers commonly accept. An inline image can be tens of thousands of
 * characters long, and it lands in rule details and messages.
 */
export const MAX_DATA_URL_CHARS = 64;
export const MAX_URL_CHARS = 2048;

/** Page JavaScript defining `shortUrl(url)` */
const SHORT_URL = `const shortUrl = (url) => {
    if (typeof url !== 'string') return url;
    const max = /^data:/i.test(url) ? ${MAX_DATA_URL_CHARS} : ${MAX_URL_CHARS};
    return url.length > max ? url.slice(0, max) + '…' : url;
  };`;

let webVitalsSource: string | null = null;

/**
 * Source of the `web-vitals` attribution IIFE build, read once per process.
 *
 * The package's `exports` map blocks deep subpath resolution, so the file is
 * located relative to the resolved main entry (both live in `dist/`).
 */
function webVitalsBuild(): string {
  if (webVitalsSource === null) {
    const require = createRequire(import.meta.url);
    const distDir = dirname(require.resolve('web-vitals'));
    webVitalsSource = readFileSync(join(distDir, 'web-vitals.attribution.iife.js'), 'utf8');
  }
  return webVitalsSource;
}

/**
 * The collector, as page JavaScript. Runs in the top frame only, before any
 * page script. `reportAllChanges` makes every new candidate arrive as it
 * happens, so the latest reading is there without waiting for the page-hide
 * that normally finalises LCP and CLS.
 */
const INSTALL = `
  const store = { metrics: {}, lcpCandidates: [], cls: null, longTasks: [], slowestInteraction: null, imageLoads: [], resources: new Map() };
  Object.defineProperty(window, '${STORE}', { value: store });
  const options = { reportAllChanges: true };
  ${DESCRIBE_ELEMENT}
  ${SHORT_URL}

  // Every LCP candidate, described while its element is in the page
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (store.lcpCandidates.length >= ${MAX_LCP_CANDIDATES}) store.lcpCandidates.shift();
        const el = entry.element;
        store.lcpCandidates.push({
          entry,
          element: el ? describe(el) : undefined,
          node: el
            ? {
                tag: el.localName,
                loading: el.getAttribute('loading') || undefined,
                fetchPriority: el.getAttribute('fetchpriority') || undefined,
                currentSrc: typeof el.currentSrc === 'string' && el.currentSrc ? shortUrl(el.currentSrc) : undefined,
              }
            : undefined,
        });
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch (e) {
    // No LCP support; the metric goes unreported too
  }

  const subscribe = {
    onLCP: (metric) => { store.metrics.lcp = metric.value; },
    onCLS: (metric) => { store.metrics.cls = metric.value; store.cls = metric; },
    onINP: (metric) => { store.metrics.inp = metric.value; },
    onFCP: (metric) => { store.metrics.fcp = metric.value; },
    onTTFB: (metric) => { store.metrics.ttfb = metric.value; },
  };
  for (const name of Object.keys(subscribe)) {
    try {
      webVitals[name](subscribe[name], options);
    } catch (e) {
      // A metric this browser does not support goes unreported
    }
  }

  // web-vitals waits for the page to be idle before it reports INP, and on a
  // page that never is, or in some headless browsers, no value arrives. With
  // the few interactions of a render, INP is the slowest of them
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.interactionId) store.slowestInteraction = Math.max(store.slowestInteraction || 0, entry.duration);
      }
    }).observe({ type: 'event', buffered: true, durationThreshold: 16 });
  } catch (e) {
    // No event timing; INP goes unreported
  }

  // Long tasks feed TBT, which web-vitals does not cover
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        store.longTasks.push({ start: entry.startTime, duration: entry.duration });
      }
    }).observe({ type: 'longtask', buffered: true });
  } catch (e) {
    // No longtask support; TBT goes unreported
  }

  // Each resource's timing, for the LCP sub-parts. The performance timeline
  // keeps only the first 250 (the resource timing buffer), so on a page
  // with many requests the LCP image's is often not there; an observer is
  // given every entry.
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (store.resources.size >= ${MAX_RESOURCE_TIMINGS}) return;
        if (!store.resources.has(entry.name)) store.resources.set(entry.name, entry);
      }
    }).observe({ type: 'resource', buffered: true });
  } catch (e) {
    // No resource timing; the timeline's own buffer is read instead
  }

  // When each image finished loading, so a layout shift can be matched to
  // the image whose arrival caused it. Load events do not bubble, but a
  // capturing listener on the document sees them.
  document.addEventListener('load', (event) => {
    const target = event.target;
    if (!target || target.localName !== 'img') return;
    if (store.imageLoads.length >= ${MAX_IMAGE_LOADS}) return;
    store.imageLoads.push({ node: target, at: performance.now() });
  }, true);
`;

/**
 * The script to install before navigation. Throws when the `web-vitals`
 * build cannot be read. The desktop app then renders without the collector
 * (`installCollector`); the CLI's render fails, and the audit goes on
 * without a render, as when no browser starts.
 */
export function vitalsInitScript(): string {
  return `(() => {
  if (window !== window.top || window.${STORE}) return;
  ${webVitalsBuild()}
  ;
  if (typeof webVitals !== 'object' || !webVitals) return;
  ${INSTALL}
})();`;
}

/**
 * Read what the collector saw, as `CoreWebVitals`. Evaluates to null when
 * the collector was never installed in this page.
 */
export const VITALS_READ_SCRIPT = `(() => {
  const store = window.${STORE};
  if (!store) return null;
  const round = (value) => Math.round(value);
  const m = store.metrics;
  const out = {};

  ${DESCRIBE_ELEMENT}
  ${SHORT_URL}

  if (typeof m.lcp === 'number') {
    out.lcp = round(m.lcp);
    const nav = performance.getEntriesByType('navigation')[0];
    const shift = (nav && nav.activationStart) || 0;
    // The candidate LCP is: the last one painted at the reported time (of two
    // painted in one frame, the browser reports the larger one last)
    const at = store.lcpCandidates.filter((c) => Math.abs(c.entry.startTime - shift - m.lcp) < 1);
    const lcp = at[at.length - 1] || store.lcpCandidates[store.lcpCandidates.length - 1];
    if (lcp) {
      if (lcp.element) out.lcpElement = lcp.element;
      if (lcp.entry.url) out.lcpResourceUrl = shortUrl(lcp.entry.url);
      if (lcp.node) out.lcpNode = lcp.node;
      // The four sub-parts web.dev's "Optimize LCP" splits LCP into: the
      // server's first byte; the wait until the LCP resource is requested;
      // its download; and the wait from download to paint. A text element
      // has no resource, and an inline image (data:, blob:) is not
      // downloaded, so their middle two are zero. An image whose timing is
      // missing gets no sub-parts: without it, its download would be
      // counted as render delay.
      const url = lcp.entry.url;
      const fetched = !!url && !/^(data|blob):/i.test(url);
      const resource = fetched
        ? (store.resources && store.resources.get(url)) ||
          performance.getEntriesByType('resource').find((r) => r.name === url)
        : undefined;
      if (nav && (!fetched || resource)) {
        const ttfb = Math.max(0, nav.responseStart - shift);
        const requested = Math.max(ttfb, resource ? (resource.requestStart || resource.startTime) - shift : 0);
        const loaded = Math.max(requested, resource ? resource.responseEnd - shift : 0);
        const painted = Math.max(loaded, m.lcp);
        out.lcpParts = {
          ttfb: round(ttfb),
          loadDelay: round(requested - ttfb),
          loadTime: round(loaded - requested),
          renderDelay: round(painted - loaded),
        };
      }
    }
  }
  if (typeof m.fcp === 'number') out.fcp = round(m.fcp);
  if (typeof m.ttfb === 'number') out.ttfb = round(m.ttfb);
  const inp = typeof m.inp === 'number' ? m.inp : store.slowestInteraction;
  if (typeof inp === 'number') out.inp = round(inp);

  if (typeof m.cls === 'number') {
    // A CLS of 0 is a real, good result, not a missing one
    out.cls = Math.round(m.cls * 1000) / 1000;
    const a = (store.cls && store.cls.attribution) || {};
    if (a.largestShiftTarget) out.clsLargestShiftTarget = a.largestShiftTarget;
    const entry = a.largestShiftEntry;
    if (entry) {
      // The moved nodes still in the page, in document order. A moved node
      // can be text (a paragraph's text after a line break, text straight in
      // the body); it is described by the element that holds it.
      const holder = (n) => (n.nodeType === 1 ? n : n.parentElement);
      // An image's box is held before it loads: width and height attributes
      // or a CSS aspect-ratio give a ratio, and a CSS height in length units
      // gives the height. getComputedStyle resolves height to pixels whether
      // or not it was set, so the set value is read from the typed OM, where
      // an unset height stays "auto". A percentage is left out: against a
      // parent of auto height it behaves as auto.
      const reservesBox = (img) => {
        if (getComputedStyle(img).aspectRatio !== 'auto') return true;
        try {
          const height = img.computedStyleMap().get('height');
          return !!height && String(height) !== 'auto' && height.unit !== 'percent';
        } catch (e) {
          return false;
        }
      };
      // An image in a fixed or absolutely placed box (a cookie banner) is out
      // of the flow: it can grow without moving what is outside that box
      const outOfFlow = (img, moved) => {
        for (let el = img; el && !el.contains(moved); el = el.parentElement) {
          const position = getComputedStyle(el).position;
          if (position === 'fixed' || position === 'absolute') return true;
        }
        return false;
      };
      const sources = (entry.sources || [])
        .map((s) => s.node)
        .filter((n) => n && (n.nodeType === 1 || n.nodeType === 3) && n.isConnected && holder(n));
      sources.sort((x, y) => (x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
      const first = sources[0];
      const preceding = [];
      if (first) {
        for (const load of store.imageLoads) {
          const img = load.node;
          if (!img.isConnected || sources.includes(img)) continue;
          // The image comes before the first moved element in the document
          if (!(img.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
          if (img.contains(first) || outOfFlow(img, first)) continue;
          const box = img.getBoundingClientRect();
          if (box.height < 1 || box.width < 1) continue;
          preceding.push({ img, at: load.at, box });
        }
        // Nearest to the moved element first
        preceding.sort((x, y) => (x.img.compareDocumentPosition(y.img) & Node.DOCUMENT_POSITION_FOLLOWING ? 1 : -1));
      }
      out.clsShift = {
        time: round(entry.startTime),
        value: Math.round(entry.value * 1000) / 1000,
        sources: [...new Set(sources.map((n) => describe(holder(n))))].slice(0, 5),
        precedingImages: preceding.slice(0, ${MAX_PRECEDING_IMAGES}).map(({ img, at, box }) => ({
          element: describe(img),
          src: shortUrl(img.currentSrc || img.src),
          sized: reservesBox(img),
          loadedAt: round(at),
          height: round(box.height),
        })),
      };
    }
  }

  // TBT: long-task time beyond the 50 ms budget, counted after FCP. Lighthouse
  // bounds the window at TTI; there is no TTI here, so this is the FCP-onward
  // sum: close on typical pages, an overestimate on ones busy long after load.
  if (out.fcp !== undefined) {
    const fcp = out.fcp;
    out.tbt = round(store.longTasks
      .filter((task) => task.start + task.duration > fcp)
      .reduce((total, task) => total + Math.max(0, task.duration - 50), 0));
  }
  return out;
})()`;
