/**
 * Phone-layout probes: what a page looks like at a phone's width.
 *
 * They run only in the mobile render (393 CSS pixels wide, a mobile
 * User-Agent and touch), where the page lays out as a phone shows it. Each one
 * is bounded: a sample of text, a cap on the elements it measures, and the
 * probe timeout.
 *
 * Sizes are as the phone displays them. The font-size and tap-target probes
 * multiply by the phone's zoom (`visualViewport.scale`), which is under 1 for
 * one of two causes:
 * - the page has no device-width viewport: it is laid out 980 pixels wide
 *   and shown zoomed out to fit the screen, so its 16-pixel text appears
 *   about 6 pixels tall;
 * - its viewport is `width=device-width` without `initial-scale=1`, and its
 *   content is wider than the screen: the phone zooms out until the content
 *   fits (Chrome's shrink-to-fit), and every size shrinks with it.
 * The zoom is 1 on a page with `width=device-width, initial-scale=1`, and on
 * a device-width page whose content fits. `whyZoomedOut` tells the causes
 * apart from the page width reading.
 */

import type { RenderProbe } from './probe.js';
import { DESCRIBE_ELEMENT } from './describe.js';

/**
 * Lighthouse's legible-font-size audit (removed in Lighthouse 13; its page
 * keeps the criterion): text under 12 CSS pixels is too small to read on a
 * phone, and a page is flagged when 40% or more of its text is smaller, so at
 * least 60% should be 12 pixels or larger.
 * https://developer.chrome.com/docs/lighthouse/seo/font-size
 */
export const LEGIBLE_FONT_PX = 12;
export const LEGIBLE_TEXT_SHARE = 0.6;

/**
 * WCAG 2.2 success criterion 2.5.8, Target Size (Minimum), Level AA: a
 * target is at least 24 by 24 CSS pixels, or a 24-pixel circle centred on it
 * touches no other target. https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum
 */
export const MIN_TARGET_PX = 24;

/**
 * Letters of plain text a line of links needs around them to be a sentence
 * when the text is in elements of its own, as page builders write it. The
 * separators, badges and short labels of a menu stay under it.
 */
const SENTENCE_LETTERS = 20;

/** Visible text nodes sampled, in document order */
const TEXT_SAMPLE = 400;
/**
 * Interactive elements measured, in document order. A menu alone can hold a
 * thousand links, and the crowded ones are often in the footer after them.
 */
export const TARGET_LIMIT = 5000;
/** Elements looked at for one wider than the viewport */
const ELEMENT_LIMIT = 3000;

/** Text set below the legible size, and how much of the sampled text that is */
export interface FontSizeSample {
  /** Visible text nodes read */
  sampledNodes: number;
  /** Characters of visible text read */
  sampledChars: number;
  /** Characters displayed below 12 pixels */
  smallChars: number;
  /** The first few small pieces of text, with their displayed size */
  small: Array<{ element: string; fontSize: number; text: string }>;
  /** The phone's zoom when the page loaded; under 1 when it is shown zoomed out */
  zoom: number;
}

/**
 * Whether the page is wider than the phone's viewport. web.dev, "Responsive
 * web design basics": forcing the user to scroll horizontally to see the
 * whole page is a poor experience; content should fit the viewport.
 * https://web.dev/articles/responsive-web-design-basics
 */
export interface ContentWidth {
  /** Layout viewport width, CSS pixels */
  viewportWidth: number;
  /**
   * The phone screen's width, CSS pixels. A layout viewport wider than this
   * means the page sets no device-width viewport and is shown zoomed out.
   */
  screenWidth: number;
  /** Width of the page's content, CSS pixels */
  contentWidth: number;
  /** The root or body hides horizontal overflow, so the page cannot scroll sideways */
  clipped: boolean;
  /**
   * The outermost elements that reach past the viewport's right edge.
   * `escapes` names a scrolling or clipping box around the element that does
   * not hold it: it is positioned against something outside that box.
   */
  widest: Array<{ element: string; right: number; escapes?: string }>;
  /** The phone's zoom when the page loaded; under 1 when it is shown zoomed out */
  zoom?: number;
}

/**
 * Whether the page is laid out wider than the phone's screen: it has no
 * device-width viewport (980 pixels without a viewport tag, or a fixed
 * `width=`). One pixel over is rounding.
 */
export function laidOutWiderThanScreen(width: ContentWidth): boolean {
  return typeof width.screenWidth === 'number' && width.screenWidth > 0 && width.viewportWidth > width.screenWidth + 1;
}

/**
 * Why the phone shows the page below its full size, as a clause for a
 * message; empty when it does not. The page width reading from the same
 * render tells the two causes apart (see the top of this file); without it
 * the clause gives the zoom alone.
 */
export function whyZoomedOut(zoom: number | undefined, width: ContentWidth | undefined): string {
  if (typeof zoom !== 'number' || zoom >= 1) return '';
  const size = `${Math.round(zoom * 100)}% size`;
  if (width && typeof width.viewportWidth === 'number' && typeof width.contentWidth === 'number') {
    if (laidOutWiderThanScreen(width)) {
      return `the page has no device-width viewport, so the phone shows it at ${size}`;
    }
    if (width.contentWidth > width.viewportWidth + 1) {
      return `content ${width.contentWidth}px wide does not fit the ${width.viewportWidth}px screen, so the phone zooms out and shows the page at ${size}`;
    }
  }
  return `the phone shows the page at ${size}`;
}

/** Tap targets displayed smaller than 24x24 pixels with another target too close */
export interface TapTargets {
  /** Visible interactive elements measured */
  checked: number;
  /** Interactive elements left unmeasured once the limit was reached; absent when all were looked at */
  notLookedAt?: number;
  /** Of those, smaller than 24x24 */
  undersized: number;
  /** Undersized and crowded: the ones that fail 2.5.8 */
  crowded: number;
  /** Displayed sizes, in pixels */
  examples: Array<{ element: string; width: number; height: number }>;
  /** The phone's zoom when the page loaded; under 1 when it is shown zoomed out */
  zoom: number;
}

/** The phone's zoom, as page JavaScript */
const ZOOM = `const zoom = (window.visualViewport && window.visualViewport.scale) || 1;`;

/**
 * Page JavaScript defining `clipsOf(element)`: the elements around it whose
 * overflow is not visible, nearest first, with whether each one holds it. An
 * absolutely positioned element is held only from its containing block up,
 * and a fixed one by none of them.
 */
const CLIPS_OF = `const clipsOf = (el) => {
    const clips = [];
    let position = getComputedStyle(el).position;
    for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) {
      const style = getComputedStyle(up);
      const contains = style.position !== 'static' || style.transform !== 'none';
      const holds = position === 'fixed' ? style.transform !== 'none' : position !== 'absolute' || contains;
      const box = !/^(inline|contents)$/.test(style.display);
      if (box && (style.overflowX !== 'visible' || style.overflowY !== 'visible')) clips.push({ node: up, style, holds });
      if (holds) position = style.position;
    }
    return clips;
  };`;

/** How long a page made narrower gets for the transitions that starts, in ms */
const TRANSITIONS_LIMIT_MS = 1000;

/**
 * Page JavaScript that resolves once the page is laid out and painted at a
 * phone's width, and the transitions the change of width started are over. A
 * desktop menu that slides away under a media query covers the content until
 * then, as it never does on a phone that opens the page. A page with none
 * running waits two frames. One that runs for longer than the limit, or
 * without end, is not waited for.
 */
export const PHONE_WIDTH_SETTLED = `(async () => {
  scrollTo(0, 0);
  const end = performance.now() + ${TRANSITIONS_LIMIT_MS};
  const frames = () => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(() => done())); setTimeout(done, 500); });
  await frames();
  // One transition can start another
  for (let left = end - performance.now(); left > 0; left = end - performance.now()) {
    const running = document.getAnimations().filter((one) => {
      if (one.playState !== 'running' || one.timeline !== document.timeline || !(one.playbackRate > 0) || !one.effect) return false;
      return (one.effect.getComputedTiming().endTime - (one.currentTime || 0)) / one.playbackRate <= left;
    });
    if (running.length === 0) return;
    await Promise.race([Promise.all(running.map((one) => one.finished.catch(() => {}))), new Promise((done) => setTimeout(done, left))]);
    // In a window that is not shown the clock of a transition can stand still
    for (const one of running) if (one.playState === 'running') one.finish();
    await frames();
  }
})()`;

export const FONT_SIZE_PROBE: RenderProbe = {
  id: 'fontSizes',
  family: 'phoneLayout',
  timeoutMs: 5000,
  script: `(() => {
  ${DESCRIBE_ELEMENT}
  ${ZOOM}
  const root = document.body || document.documentElement;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const line = document.createRange();
  const out = { sampledNodes: 0, sampledChars: 0, smallChars: 0, small: [], zoom: Math.round(zoom * 1000) / 1000 };
  for (let node = walker.nextNode(); node && out.sampledNodes < ${TEXT_SAMPLE}; node = walker.nextNode()) {
    const text = node.nodeValue.replace(/\\s+/g, ' ').trim();
    if (!text) continue;
    const el = node.parentElement;
    if (!el || el.closest('script, style, noscript, template, title')) continue;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const box = el.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) continue;
    // Text pushed out of its box so that a picture shows in its place: nobody
    // sees it. What waits to the right in a carousel is read once swiped to
    line.selectNodeContents(node);
    const own = line.getBoundingClientRect();
    if (own.right + scrollX <= 0 || own.bottom + scrollY <= 0) continue;
    const { overflowX, textIndent } = getComputedStyle(el);
    if (overflowX !== 'visible' && parseFloat(textIndent) > 0 && own.left >= box.right - 1) continue;
    const size = parseFloat(getComputedStyle(el).fontSize) * zoom;
    if (!isFinite(size)) continue;
    out.sampledNodes++;
    out.sampledChars += text.length;
    if (size < ${LEGIBLE_FONT_PX}) {
      out.smallChars += text.length;
      if (out.small.length < 5) out.small.push({ element: describe(el), fontSize: Math.round(size * 10) / 10, text: text.slice(0, 40) });
    }
  }
  return out;
})()`,
};

export const CONTENT_WIDTH_PROBE: RenderProbe = {
  id: 'contentWidth',
  family: 'phoneLayout',
  timeoutMs: 5000,
  script: `(() => {
  ${DESCRIBE_ELEMENT}
  ${ZOOM}
  ${CLIPS_OF}
  const root = document.documentElement;
  const viewportWidth = root.clientWidth;
  const screenWidth = window.outerWidth || screen.width;
  const contentWidth = root.scrollWidth;
  // The viewport takes the root's overflow, or the body's when the root's is visible
  const rootOverflow = getComputedStyle(root).overflowX;
  const overflow = rootOverflow !== 'visible' || !document.body ? rootOverflow : getComputedStyle(document.body).overflowX;
  const clipped = overflow === 'hidden' || overflow === 'clip';
  const widest = [];
  // What is fixed to the screen adds nothing to the page's width
  const isFixed = (el) => {
    for (let at = el; at && at !== document.body; at = at.parentElement) if (getComputedStyle(at).position === 'fixed') return true;
    return false;
  };
  if (contentWidth > viewportWidth && !clipped && document.body) {
    const all = document.body.getElementsByTagName('*');
    for (let i = 0; i < all.length && i < ${ELEMENT_LIMIT} && widest.length < 5; i++) {
      const el = all[i];
      const box = el.getBoundingClientRect();
      if (box.width < 1 || box.right <= viewportWidth + 1) continue;
      if (widest.some((w) => w.node.contains(el)) || isFixed(el)) continue;
      const clips = clipsOf(el).filter((clip) => clip.style.overflowX !== 'visible');
      if (clips.some((clip) => clip.holds)) continue;
      if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) continue;
      widest.push({ node: el, right: Math.round(box.right + window.scrollX), escaped: getComputedStyle(el).position === 'absolute' && clips[0] ? clips[0].node : null });
    }
  }
  return {
    viewportWidth,
    screenWidth,
    contentWidth,
    clipped,
    widest: widest.map((w) => ({ element: describe(w.node), right: w.right, ...(w.escaped && { escapes: describe(w.escaped) }) })),
    zoom: Math.round(zoom * 1000) / 1000,
  };
})()`,
};

export const TAP_TARGET_PROBE: RenderProbe = {
  id: 'tapTargets',
  family: 'phoneLayout',
  timeoutMs: 5000,
  script: `(() => {
  ${DESCRIBE_ELEMENT}
  ${ZOOM}
  ${CLIPS_OF}
  const MIN = ${MIN_TARGET_PX};
  const selector = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menuitem"]';
  // The text a line of links runs in, outside its links and controls
  const lineText = (node) => {
    let text = '';
    for (const child of node.childNodes) {
      if (child.nodeType === 3) text += child.nodeValue;
      else if (child.nodeType === 1 && !child.matches(selector) && getComputedStyle(child).display === 'inline') text += lineText(child);
    }
    return text;
  };
  // 2.5.8's inline exception: a link inside a sentence is sized by the text.
  // The text can be beside it, or in inline elements of the same line
  const inSentence = (el) => {
    const parent = el.parentElement;
    if (!parent) return false;
    for (const child of parent.childNodes) {
      if (child.nodeType === 3 && child.nodeValue.trim()) return true;
    }
    if (el.closest('nav, [role="navigation"]')) return false;
    let line = parent;
    while (line.parentElement && getComputedStyle(line).display === 'inline') line = line.parentElement;
    return (lineText(line).match(/\\p{L}/gu) || []).length >= ${SENTENCE_LETTERS};
  };
  // A click on its label sets a checkbox or radio button: the larger of the
  // two is what a finger has to meet
  const tapBox = (el, own) => {
    if (!el.matches('input[type="checkbox"], input[type="radio"]')) return own;
    let best = own;
    for (const label of el.labels || []) {
      const style = getComputedStyle(label);
      if (style.visibility !== 'visible' || style.pointerEvents === 'none') continue;
      const box = label.getBoundingClientRect();
      if (Math.min(box.width, box.height) > Math.min(best.width, best.height)) best = box;
    }
    return best;
  };
  // An inline link is drawn as high as its line of text, and the picture or
  // block inside it takes the tap too
  const linkBox = (el, own) => {
    if (getComputedStyle(el).display !== 'inline') return own;
    let { left, top, right, bottom } = own;
    for (const child of el.querySelectorAll('*')) {
      const style = getComputedStyle(child);
      if (style.visibility !== 'visible' || style.pointerEvents === 'none' || /^(inline|contents|none)$/.test(style.display) && !child.matches('img, svg, picture, video, canvas')) continue;
      if (child.parentElement.closest('svg')) continue;
      const box = child.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) continue;
      left = Math.min(left, box.left);
      top = Math.min(top, box.top);
      right = Math.max(right, box.right);
      bottom = Math.max(bottom, box.bottom);
    }
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  };
  // A picture that loads once scrolled to has no size yet, nor has its link
  const waitsForPicture = (el) => [...el.querySelectorAll('img')].some((img) => !(img.complete && img.naturalWidth > 0) && (img.loading === 'lazy' || img.dataset.src || img.dataset.srcset || /(^|\\s)lazy/.test(img.className)));
  const targets = [];
  const found = document.querySelectorAll(selector);
  let lookedAt = 0;
  for (const el of found) {
    if (targets.length >= ${TARGET_LIMIT}) break;
    lookedAt++;
    if (el.disabled || el.closest('[inert]')) continue;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility !== 'visible' || style.pointerEvents === 'none') continue;
    const rect = linkBox(el, el.getBoundingClientRect());
    if (rect.width < 1 || rect.height < 1) continue;
    // In a closed <details>, or an accordion item folded to no height
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) continue;
    if (clipsOf(el).some(({ node, style, holds }) => holds && ((style.overflowX !== 'visible' && node.clientWidth < 1) || (style.overflowY !== 'visible' && node.clientHeight < 1)))) continue;
    // Hidden from sight for screen readers, or until it has the focus (a skip
    // link, the radio behind a colour swatch): a finger cannot meet it
    const clips = style.overflowX !== 'visible' && style.overflowY !== 'visible';
    if ((rect.width <= 2 && rect.height <= 2) || (clips && (rect.width <= 2 || rect.height <= 2)) || (/^(absolute|fixed)$/.test(style.position) && /^rect[(][01](px)?,? [01](px)?,? [01](px)?,? [01](px)?[)]$/.test(style.clip)) || /^inset[(](50|100)%[)]$/.test(style.clipPath)) continue;
    if (style.display === 'inline' && inSentence(el)) continue;
    // As displayed: a zoomed-out page shows every target smaller
    const shown = (r) => ({ left: r.left * zoom, top: r.top * zoom, right: r.right * zoom, bottom: r.bottom * zoom, width: r.width * zoom, height: r.height * zoom });
    const box = shown(tapBox(el, rect));
    const small = box.width < MIN || box.height < MIN;
    if (small && waitsForPicture(el)) continue;
    targets.push({ el, box, own: shown(rect), small });
  }
  const distanceToBox = (x, y, box) => Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));
  const out = { checked: targets.length, ...(lookedAt < found.length && { notLookedAt: found.length - lookedAt }), undersized: 0, crowded: 0, examples: [], zoom: Math.round(zoom * 1000) / 1000 };
  for (const t of targets) {
    if (!t.small) continue;
    out.undersized++;
    const x = t.box.left + t.box.width / 2;
    const y = t.box.top + t.box.height / 2;
    const crowded = targets.some((o) => {
      if (o === t) return false;
      // Its circle touches the other target, or the other's circle
      const near = distanceToBox(x, y, o.own) < MIN / 2 || (o.small && Math.hypot(x - (o.own.left + o.own.width / 2), y - (o.own.top + o.own.height / 2)) < MIN);
      return near && !o.el.contains(t.el) && !t.el.contains(o.el);
    });
    if (!crowded) continue;
    out.crowded++;
    if (out.examples.length < 10) out.examples.push({ element: describe(t.el), width: Math.round(t.box.width), height: Math.round(t.box.height) });
  }
  return out;
})()`,
};

/** The phone-layout probes, run only in the mobile render */
export const PHONE_LAYOUT_PROBES: RenderProbe[] = [FONT_SIZE_PROBE, CONTENT_WIDTH_PROBE, TAP_TARGET_PROBE];
