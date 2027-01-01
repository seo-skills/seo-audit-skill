import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { laidOutWiderThanScreen, type ContentWidth } from '../../render/phone-layout.js';
import { agree, counted } from '../count.js';
import { isDrawn } from '../images/css-box.js';
import { hasNoBox, hasOwnRule, isClippedAway } from './markup.js';

interface ScrollIssue {
  /** Element description */
  element: string;
  /** The declaration or attribute that sets the width */
  cause: string;
}

/** Most phones held upright are 360 to 430 CSS pixels wide */
const PHONE_WIDTH = 400;
/** A line of monospace text that no phone shows whole at 16px */
const WIDE_LINE_CHARS = 60;

/**
 * Elements a stylesheet almost always caps at the width of their container
 * (`img { max-width: 100% }`). Their width says how large the file is, or how
 * much room to reserve, not how wide they are drawn.
 */
const MEDIA = new Set(['img', 'svg', 'image', 'picture', 'source', 'video', 'iframe', 'canvas', 'embed', 'object']);

/** The boxes WordPress writes with the size of the picture or the video inside; its themes cap them as they cap the picture */
const MEDIA_BOX = /(?:^|\s)(?:wp-caption|wp-video)(?=\s|$)/;
/** Tailwind's cap at the width of what is around */
const CAPPED = /(?:^|\s)!?max-w-(?:full|screen|\[100(?:%|vw)\])(?=\s|$)/;
/** Class names of a box that scrolls or clips what is wider: Tailwind's and Bootstrap's, and the frames of slider libraries */
const HOLDS = /(?:^|\s)!?(?:overflow-(?:x-)?(?:hidden|clip|auto|scroll)|table-responsive|owl-stage-outer|owl-carousel|swiper|swiper-container|slick-list)(?=\s|$)/;
const OVERFLOW = /(?:^|;)\s*overflow(?:-x)?\s*:\s*(?:auto|scroll|hidden|clip)/i;
/** A width no wider than what is around, which wins over the inline one, or a cap on it */
const OWN_CAP = /(?:^|;)\s*(?:max-width\s*:\s*(?:100%|100vw|[\d.]+%)|width\s*:\s*[\d.]+%\s*!\s*important)/i;

/** Whether a box around the element scrolls or clips it. What `<body>` clips is still cut off for the reader */
const isHeld = ($: CheerioAPI, box: Element): boolean =>
  HOLDS.test(box.attribs['class'] ?? '') || (box.name !== 'body' && box.name !== 'html' && hasOwnRule($, box, OVERFLOW));

/** A cell's width shares out the table's, so a table as wide as its box keeps its cells in it */
function sharesWidth($: CheerioAPI, cell: Element): boolean {
  const { style = '', width = '' } = ($(cell).closest('table').get(0) as Element | undefined)?.attribs ?? {};
  return /^[\d.]+%/.test(property(style, 'width') ?? width.trim());
}

/** What makes a phone lay the page out wider than its screen, and the rule that reports it if one does; null when the viewport tag fits the page to the phone, as one that gives only a scale does too */
function whyWiderThanScreen($: CheerioAPI): string | null {
  const viewport = $('meta[name="viewport" i]').attr('content')?.trim() ?? '';
  if (/device-width|initial-scale/i.test(viewport)) return null;
  if (viewport === '') return 'has no viewport tag with content (core-viewport-present reports it)';
  if (/width\s*=\s*\d/i.test(viewport)) return 'sets a fixed width in its viewport tag (mobile-viewport-width reports it)';
  return `has a viewport tag that sets no width, "${viewport.slice(0, 80)}"`;
}

const property = (style: string, name: string): string | undefined =>
  new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i').exec(style)?.[1].trim().toLowerCase();

/**
 * Rule: Horizontal Scroll
 *
 * Horizontal scrolling makes a page hard to read on a phone.
 *
 * Without a render the rule can only read what the HTML itself fixes: an
 * inline `width` in pixels wider than a phone, or a wide `width` attribute on
 * a table, with no `max-width` and nothing around it that scrolls or clips it
 * by its inline style, by the page's own `<style>` or by a class name known for
 * it (`overflow-hidden`, a slider's frame).
 * An element with no box on a phone (`hidden xl:grid`, or a rule of the page's
 * own `<style>`) is left out, and so is
 * one an inline `clip-path` cuts away entirely.
 * It warns at most, because a stylesheet it cannot read may still hold the
 * element in. An image, video or iframe is judged only on a page with no
 * stylesheet at all, and so is a <pre> with long lines, and the box WordPress
 * puts around a picture: nothing can be holding those in. On other pages their width is the file's size, and the site's CSS
 * decides how wide they are drawn. Finding nothing proves nothing either: a
 * stylesheet can still make the page wider than the screen, so the rule then
 * says it was not measured.
 *
 * When the mobile render ran, the rule reads the laid-out page instead: the
 * content is wider than the phone's viewport and the page can scroll
 * sideways (web.dev, "Responsive web design basics": content should fit
 * the viewport, because scrolling sideways to see the page is a poor
 * experience). One pixel over is layout rounding, not a scrolling page.
 * On a `width=device-width` viewport without `initial-scale=1` the phone
 * zooms out to fit the wider content instead of scrolling; that fails too,
 * and the message says so.
 * A page without a device-width viewport is laid out wider than the screen
 * and shown zoomed out, however wide its content; that is the viewport
 * rules' finding, so this rule only says so, with a render or without.
 */
export const horizontalScrollRule = defineRule({
  id: 'mobile-horizontal-scroll',
  name: 'Horizontal Scroll',
  description: 'Flags elements likely to overflow a phone screen sideways',
  category: 'mobile',
  weight: 15,
  run: (context: AuditContext) => {
    const measured = judgeMeasured(context);
    if (measured) return measured;

    const { $ } = context;

    const issues: ScrollIssue[] = [];
    /** Widths of the boxes a WordPress theme caps, or fails to */
    const mediaBoxes: number[] = [];

    const unstyled = $('link[rel~="stylesheet" i], link[as="style" i], style').length === 0;
    if (unstyled) {
      $('pre').each((_, el) => {
        const longest = Math.max(...$(el).text().split('\n').map((line) => line.trimEnd().length));
        const style = $(el).attr('style') ?? '';
        if (longest <= WIDE_LINE_CHARS || /overflow|white-space\s*:\s*(?:pre-wrap|pre-line|normal)/i.test(style)) return;
        issues.push({ element: 'pre', cause: `a line of ${longest} characters, with no scrolling or wrapping` });
      });
    }

    $('[style*="width" i], [width]').each((_, el) => {
      const tag = el.tagName.toLowerCase();
      const isMedia = MEDIA.has(tag);
      // A <source> or an SVG <image> takes its box from the element around it
      if (isMedia && (!unstyled || tag === 'source' || tag === 'image' || 'srcset' in el.attribs || 'sizes' in el.attribs)) return;
      const $el = $(el);
      const style = $el.attr('style') ?? '';
      const className = $el.attr('class') ?? '';
      if (property(style, 'max-width') || CAPPED.test(className) || isClippedAway(style)) return;
      const inline = /^(\d+(?:\.\d+)?)px\b/.exec(property(style, 'width') ?? property(style, 'min-width') ?? '');
      const attribute = /^\s*(\d+)\s*(?:px)?\s*$/i.exec(property(style, 'width') ? '' : ($el.attr('width') ?? ''));
      const takesWidth = isMedia || tag === 'table' || tag === 'td' || tag === 'th';
      const width = inline ? parseFloat(inline[1]) : takesWidth && attribute ? parseInt(attribute[1], 10) : 0;
      if (width <= PHONE_WIDTH || hasNoBox($, el) || hasOwnRule($, el, OWN_CAP)) return;
      if ((tag === 'td' || tag === 'th') && sharesWidth($, el)) return;

      // The page's own <style> takes it off a phone: the wide drawing of a pair, say
      if ([el, ...$el.parents().toArray()].some((node) => isDrawn($, node, 'phone') !== true)) return;

      // Something around it scrolls or clips, or it was counted already
      const held = $el.parents().toArray().some((parent) => {
        const around = $(parent).attr('style') ?? '';
        return (
          /auto|scroll|hidden|clip/.test(`${property(around, 'overflow') ?? ''} ${property(around, 'overflow-x') ?? ''}`) ||
          isHeld($, parent)
        );
      });
      if (held) return;
      if (!unstyled && MEDIA_BOX.test(className)) {
        mediaBoxes.push(width);
        return;
      }

      const id = $el.attr('id');
      const [firstClass] = className.trim().split(/\s+/);
      issues.push({
        element: id ? `${tag}#${id}` : firstClass ? `${tag}.${firstClass}` : tag,
        cause: inline ? `width: ${width}px` : `width="${width}"`,
      });
    });

    if (issues.length === 0) {
      const found =
        mediaBoxes.length > 0
          ? `${counted(mediaBoxes.length, 'box', 'boxes')} WordPress puts around a picture or a video ${agree(mediaBoxes.length, 'is', 'are')} written up to ${Math.max(...mediaBoxes)}px wide. Most themes cap them at the width of the screen; whether this one does`
          : 'No visible element in the HTML is fixed wider than a phone screen, but whether the page scrolls sideways';
      return notMeasured(
        'mobile-horizontal-scroll',
        `${found} is known only once a phone lays it out: audit the page by itself with --mobile, or crawl with --render --phone-layout`,
        { totalIssues: 0, ...(mediaBoxes.length > 0 && { mediaBoxes: mediaBoxes.length, widestMediaBoxPx: Math.max(...mediaBoxes) }) },
        'needs-render'
      );
    }

    const wider = whyWiderThanScreen($);
    if (wider) {
      return notMeasured(
        'mobile-horizontal-scroll',
        `The page ${wider}, so a phone lays it out wider than the screen and shows it zoomed out. Set width=device-width first, then check the width again`,
        { totalIssues: 0, wideElements: issues.length },
        'needs-render'
      );
    }

    return warn(
      'mobile-horizontal-scroll',
      `${counted(issues.length, 'element')} ${agree(issues.length, 'is', 'are')} fixed wider than a phone screen and may scroll the page sideways or be cut off at its edge`,
      {
        issues: issues.slice(0, 10),
        totalIssues: issues.length,
        recommendation: 'Replace the fixed width with max-width: 100%, or wrap a wide table in a container with overflow-x: auto.',
      }
    );
  },
});

/**
 * The page's width as the mobile render laid it out, when it ran; null
 * otherwise, so the rule falls back to reading the source.
 */
function judgeMeasured(context: AuditContext): RuleResult | null {
  const width = context.mobileProbes?.['contentWidth'] as ContentWidth | undefined;
  if (!width || typeof width.viewportWidth !== 'number' || typeof width.contentWidth !== 'number') return null;

  const details = { measured: 'phone-width render', ...width };
  const overflows = width.contentWidth > width.viewportWidth + 1;
  // First: without a device-width viewport the layout is not the screen's
  // width, so content wider than it says nothing about the phone
  if (laidOutWiderThanScreen(width)) {
    const layout = `The page has no device-width viewport, so a ${width.screenWidth}px phone lays it out ${width.viewportWidth}px wide and shows it zoomed out`;
    return pass(
      'mobile-horizontal-scroll',
      overflows
        ? `${layout}; its content is ${width.contentWidth}px wide. Set a device-width viewport (the viewport rules report it), then check the width again`
        : `${layout}; its content fits that layout. The viewport rules report the missing viewport`,
      details
    );
  }
  if (overflows && !width.clipped) {
    const first = width.widest[0];
    const box = first?.escapes;
    const widest = first ? `; it reaches past the edge at ${first.element}${box ? `, which is positioned outside ${box}, the box meant to hold it` : ''}` : '';
    // Without initial-scale=1 the phone zooms out to fit the content instead
    const zoomed =
      typeof width.zoom === 'number' && width.zoom < 1
        ? `, so the phone zooms out and shows the page at ${Math.round(width.zoom * 100)}% size`
        : ' and scrolls sideways';
    return fail(
      'mobile-horizontal-scroll',
      `The page is ${width.contentWidth}px wide on a ${width.viewportWidth}px phone screen${zoomed}${widest}`,
      box ? { ...details, recommendation: 'Give the scrolling box the message names position: relative, so that its overflow holds the absolutely positioned elements inside it too.' } : details
    );
  }
  return pass(
    'mobile-horizontal-scroll',
    overflows
      ? `The page fits a ${width.viewportWidth}px phone screen (wider content is clipped, not scrollable)`
      : `The page fits a ${width.viewportWidth}px phone screen`,
    details
  );
}
