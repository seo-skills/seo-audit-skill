import type { CheerioAPI } from 'cheerio';
import { cssByScope } from '../../pages/page-styles.js';
import type { AnyNode, Element } from 'domhandler';
import type { AuditContext, RuleResult } from '../../types.js';
import { isHidden, ownDeclarations, topLevelRules } from './markup.js';
import { bodyTextWithout } from '../content/utils/text-extractor.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import {
  LEGIBLE_FONT_PX,
  LEGIBLE_TEXT_SHARE,
  whyZoomedOut,
  type ContentWidth,
  type FontSizeSample,
} from '../../render/phone-layout.js';
import { agree, counted } from '../count.js';

interface FontIssue {
  /** Element or CSS selector */
  location: string;
  /** Issue description */
  issue: string;
  /** Actual value found */
  value: string;
}

/** Text under the legible size a page may hold without a finding: a footnote, a count, the letters of a badge */
const NEGLIGIBLE_SHARE = 0.05;
/** The line height under which wrapped lines are hard to follow */
const MIN_LINE_HEIGHT = 1.2;
/** Text long enough to wrap on any phone */
const WRAPPING_CHARS = 100;

/** Whether declarations set a relative line height under the minimum */
function isTight(style: string | undefined): boolean {
  const match = /(?:^|;)\s*line-height\s*:\s*(\d*\.?\d+)(?:r?em)?\s*(?:!important\s*)?(?:;|$)/i.exec(style ?? '');
  return match !== null && parseFloat(match[1]) > 0 && parseFloat(match[1]) < MIN_LINE_HEIGHT;
}

/** The `font-size` that declarations write in figures, or null */
function sizeWritten(style: string | undefined): { value: number; unit: string } | null {
  const match = /(?:^|;)\s*font-size\s*:\s*(\d*\.?\d+)(px|em|rem|pt|%)/i.exec(style ?? '');
  return match ? { value: parseFloat(match[1]), unit: match[2].toLowerCase() } : null;
}

const IMPORTANT_SIZE = /(?:^|;)\s*(font-size\s*:[^;{}]*!\s*important)/gi;

/** The last `font-size` that declarations mark `!important`, or undefined */
const importantSize = (style: string): string | undefined => [...style.matchAll(IMPORTANT_SIZE)].at(-1)?.[1];

/** The declarations an element's size comes from: its style attribute, unless the page's own CSS overrules it with `!important` */
function sizeRule($: CheerioAPI, el: Element): string | undefined {
  const { style = '' } = el.attribs;
  return importantSize(style) ?? ownDeclarations($, el, /font-size\s*:[^;{}]*!\s*important/i).map(importantSize).filter((size) => size !== undefined).at(-1) ?? style;
}

/** Whether declarations give a size of their own, not one under the legible size too: a share is one of the body's */
function setsLegibleSize(style: string, base: number): boolean {
  if (!/(?:^|[;\s])font(?:-size)?\s*:\s*(?!inherit|unset)/i.test(style)) return false;
  const written = sizeWritten(style);
  if (!written) return true;
  const isShare = written.unit === 'em' || written.unit === '%';
  return convertToPixels(written.value, written.unit) * (isShare ? base / 16 : 1) >= LEGIBLE_FONT_PX;
}

/** Whether most of the page's text sits in elements that the page's own CSS or a style attribute gives a size, so that the body's does not reach it */
function textHasOwnSizes($: CheerioAPI, css: ReturnType<typeof topLevelRules>, base: number): boolean {
  const sized = new Set<AnyNode>();
  for (const { selectors, body } of css) {
    if (!setsLegibleSize(body, base)) continue;
    for (const selector of selectors) {
      if (/^(?:html|:root|\*|(?:html\s+)?body)$/i.test(selector)) continue;
      try {
        for (const el of $('body').find(selector).toArray()) sized.add(el);
      } catch {
        // A selector this parser does not know
      }
    }
  }
  for (const el of $('body [style*="font" i]').toArray()) if (setsLegibleSize($(el).attr('style')!, base)) sized.add(el);
  let own = 0;
  let all = 0;
  const walk = (node: AnyNode, inSized: boolean): void => {
    if (node.type === 'text') {
      const { length } = node.data.replace(/\s+/g, ' ').trim();
      all += length;
      if (inSized) own += length;
    } else if ('children' in node && !/^(?:script|style|noscript|template)$/.test((node as Element).name)) {
      const next = inSized || sized.has(node);
      for (const child of node.children) walk(child, next);
    }
  };
  for (const body of $('body').toArray()) walk(body, false);
  return all > 0 && own / all >= LEGIBLE_TEXT_SHARE;
}

/**
 * Rule: Mobile Font Size
 *
 * Checks that text is large enough to read on a phone. Without a render only
 * the page's own HTML is certain: a base font size under 12px, or most of the
 * text written under it by inline styles, fails; some text under 12px, or
 * paragraphs with lines set closer than 1.2, warns; otherwise the rule is not
 * measured.
 *
 * When the mobile render ran, the rule reads the font size of a sample of
 * visible text as the phone displays it instead: under 60% of the text at
 * 12px or more fails, the line Lighthouse's legible-font-size audit drew
 * (developer.chrome.com/docs/lighthouse/seo/font-size); more than 5% under it
 * warns, and less is named in a pass. A page the phone
 * shows zoomed out has its text measured at the size it appears, and the
 * message says why: the page has no device-width viewport, or its content is
 * wider than the screen and the phone shrinks the page to fit.
 */
export const fontSizeRule = defineRule({
  id: 'mobile-font-size',
  name: 'Mobile Font Size',
  description: 'Checks for readable font sizes on mobile devices',
  category: 'mobile',
  weight: 15,
  run: (context: AuditContext) => {
    const measured = judgeMeasured(context);
    if (measured) return measured;

    const { $ } = context;

    // One small size in a stylesheet says nothing about how much text uses it,
    // so without a layout only sizes written on the text itself are judged
    const inlineSize = (style: string | undefined): number | null => {
      const written = sizeWritten(style);
      return written ? convertToPixels(written.value, written.unit) : null;
    };
    // A <style> rule for the whole page counts too, outside @media and the like
    const css = topLevelRules(cssByScope($).get(null) ?? '');
    const fromCss = (pattern: RegExp) =>
      css.filter((rule) => rule.selectors.some((selector) => pattern.test(selector))).map((rule) => rule.body);
    const base =
      inlineSize($('body').attr('style')) ??
      fromCss(/^(?:html\s+)?body$/i).map(inlineSize).filter((size) => size !== null).at(-1) ??
      inlineSize($('html').attr('style')) ??
      fromCss(/^(?:html|:root)$/i).map(inlineSize).filter((size) => size !== null).at(-1) ??
      null;
    // `em` and `%` are shares of the size around them, and that can come from a stylesheet not read here
    const around = base ?? ($('link[rel~="stylesheet" i]').length > 0 ? null : 16);
    const sizeOf = (el: Element): number | null => {
      const written = sizeWritten(sizeRule($, el));
      if (!written) return null;
      if (written.unit !== 'em' && written.unit !== '%') return convertToPixels(written.value, written.unit);
      const share = written.unit === '%' ? written.value / 100 : written.value;
      for (let up = el.parent as Element | null; up && up.type === 'tag' && up.name !== 'body'; up = up.parent as Element | null) {
        if (sizeWritten(up.attribs.style)) {
          const size = sizeOf(up);
          return size === null ? null : size * share;
        }
        // The browser draws these at a size of their own
        if (/^(?:h[1-6]|small|big|sub|sup|code|pre|kbd|samp)$/.test(up.name)) return null;
      }
      return around === null ? null : around * share;
    };
    let smallChars = 0;
    const small: FontIssue[] = [];
    $('body [style*="font-size" i]').each((_, el) => {
      const size = sizeOf(el as Element);
      if (size === null || size >= LEGIBLE_FONT_PX) return;
      const text = $(el).text().replace(/\s+/g, ' ').trim();
      // `font-size: 0` closes the gaps between inline blocks; nothing is read at it
      if (size === 0 || text === '' || isHidden($, el)) return;
      // Text inside another small element is counted with that one
      if ($(el).parents('[style]').toArray().some((parent) => (sizeOf(parent as Element) ?? 99) < LEGIBLE_FONT_PX)) return;
      smallChars += text.length;
      small.push({ location: `${el.tagName.toLowerCase()}: "${text.slice(0, 20)}"`, issue: `Font size below ${LEGIBLE_FONT_PX}px`, value: `${Math.round(size * 10) / 10}px` });
    });
    const totalChars = bodyTextWithout($, 'script, style, noscript, template').replace(/\s+/g, ' ').trim().length;

    // A site builder sets a tiny size on <body> and the real one on each text
    if (base !== null && base < LEGIBLE_FONT_PX && !textHasOwnSizes($, css, base)) {
      return fail('mobile-font-size', `The page's base font size is ${base}px, too small to read on a phone`, {
        baseFontPx: base,
        recommendation: `Use 16px for body text and nothing under ${LEGIBLE_FONT_PX}px.`,
      });
    }
    if (totalChars > 0 && smallChars / totalChars > 1 - LEGIBLE_TEXT_SHARE) {
      return fail(
        'mobile-font-size',
        `${Math.round((smallChars / totalChars) * 100)}% of the text is written under ${LEGIBLE_FONT_PX}px by inline styles`,
        { issues: small.slice(0, 10), totalIssues: small.length, recommendation: `Use 16px for body text and nothing under ${LEGIBLE_FONT_PX}px.` }
      );
    }
    // Lines this close touch each other once a paragraph wraps on a phone
    const tight = $('p[style*="line-height" i], li[style*="line-height" i]')
      .toArray()
      .filter((el) => $(el).text().trim().length >= WRAPPING_CHARS && isTight($(el).attr('style')) && !isHidden($, el));
    const tightParagraphs = fromCss(/^(?:(?:html\s+)?body|p)$/i).some(isTight);
    if (small.length > 0 || tight.length > 0 || tightParagraphs) {
      const found = [
        ...(small.length > 0 ? [`${smallChars} characters of text are under ${LEGIBLE_FONT_PX}px by inline styles`] : []),
        ...(tight.length > 0 ? [`${counted(tight.length, 'paragraph')} ${agree(tight.length, 'has', 'have')} a line height under ${MIN_LINE_HEIGHT}`] : []),
        ...(tightParagraphs ? [`the page's own CSS sets paragraph lines under ${MIN_LINE_HEIGHT}`] : []),
      ];
      return warn('mobile-font-size', `Hard to read on a phone: ${found.join('; ')}`, {
        issues: small.slice(0, 10),
        totalIssues: small.length,
        tightLineHeightCount: tight.length,
        recommendation: `Use 16px for body text, nothing under ${LEGIBLE_FONT_PX}px, and a line height of about 1.5.`,
      });
    }
    return notMeasured(
      'mobile-font-size',
      'The size text is drawn at is known only once a phone lays the page out: audit the page by itself with --mobile, or crawl with --render --phone-layout',
      { inlineSmallText: 0 },
      'needs-render'
    );
  },
});

/**
 * Font sizes as the mobile render computed them, when it ran; null otherwise,
 * so the rule falls back to reading the source.
 */
function judgeMeasured(context: AuditContext): RuleResult | null {
  const sample = context.mobileProbes?.['fontSizes'] as FontSizeSample | undefined;
  if (!sample || typeof sample.sampledChars !== 'number' || typeof sample.smallChars !== 'number') return null;

  const legible = sample.sampledChars > 0 ? (sample.sampledChars - sample.smallChars) / sample.sampledChars : 1;
  const zoom = typeof sample.zoom === 'number' ? sample.zoom : 1;
  const details = {
    measured: 'phone-width render',
    sampledNodes: sample.sampledNodes,
    sampledChars: sample.sampledChars,
    smallChars: sample.smallChars,
    legiblePercent: Math.round(legible * 100),
    small: sample.small,
    zoom,
    threshold: { minPx: LEGIBLE_FONT_PX, legibleShare: LEGIBLE_TEXT_SHARE },
  };
  if (sample.sampledChars === 0) {
    return pass('mobile-font-size', 'No visible text to measure at a phone\'s width', details);
  }
  const first = sample.small[0];
  const example = first ? `, such as "${first.text}" at ${first.fontSize}px in ${first.element}` : '';
  // Said, because the CSS sizes then look fine and the cause is the layout
  const cause = whyZoomedOut(zoom, context.mobileProbes?.['contentWidth'] as ContentWidth | undefined);
  const zoomed = cause ? ` (${cause})` : '';
  if (legible < LEGIBLE_TEXT_SHARE) {
    return fail(
      'mobile-font-size',
      `Only ${details.legiblePercent}% of the text is ${LEGIBLE_FONT_PX}px or larger at a phone's width${zoomed}${example}`,
      details
    );
  }
  if (sample.smallChars > 0) {
    const share = sample.smallChars / sample.sampledChars;
    const amount = share < 0.01 ? 'Under 1%' : `${Math.round(share * 100)}%`;
    if (share <= NEGLIGIBLE_SHARE) {
      return pass('mobile-font-size', `Nearly all measured text is ${LEGIBLE_FONT_PX}px or larger at a phone's width. ${amount} is smaller${example}`, details);
    }
    return warn('mobile-font-size', `${amount} of the text is under ${LEGIBLE_FONT_PX}px at a phone's width${example}`, details);
  }
  return pass('mobile-font-size', `All measured text is ${LEGIBLE_FONT_PX}px or larger at a phone's width`, details);
}

/**
 * Convert font size to approximate pixel value
 */
function convertToPixels(value: number, unit: string): number {
  switch (unit) {
    case 'em':
    case 'rem':
      return value * 16;
    case 'pt':
      return (value * 96) / 72; // CSS Values and Units: 1pt is 1/72 of an inch, 1px 1/96
    case '%':
      return (value / 100) * 16;
    case 'px':
    default:
      return value;
  }
}
