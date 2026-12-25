import type { AuditContext, RuleResult } from '../../types.js';
import { bodyTextWithout } from '../content/utils/text-extractor.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import {
  LEGIBLE_FONT_PX,
  LEGIBLE_TEXT_SHARE,
  whyZoomedOut,
  type ContentWidth,
  type FontSizeSample,
} from '../../render/phone-layout.js';

interface FontIssue {
  /** Element or CSS selector */
  location: string;
  /** Issue description */
  issue: string;
  /** Actual value found */
  value: string;
}

/**
 * Rule: Mobile Font Size
 *
 * Checks that text is large enough to read on a phone. Without a render only
 * inline styles are certain: a base font size under 12px, or most of the text
 * written under it, fails; otherwise the rule is not measured.
 *
 * When the mobile render ran, the rule reads the font size of a sample of
 * visible text as the phone displays it instead: under 60% of the text at
 * 12px or more fails, the line Lighthouse's legible-font-size audit drew
 * (developer.chrome.com/docs/lighthouse/seo/font-size). A page the phone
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
      const match = /(?:^|;)\s*font-size\s*:\s*(\d+(?:\.\d+)?)(px|em|rem|pt|%)/i.exec(style ?? '');
      return match ? convertToPixels(parseFloat(match[1]), match[2].toLowerCase()) : null;
    };
    const base = inlineSize($('body').attr('style')) ?? inlineSize($('html').attr('style'));
    let smallChars = 0;
    const small: FontIssue[] = [];
    $('body [style*="font-size" i]').each((_, el) => {
      const size = inlineSize($(el).attr('style'));
      if (size === null || size >= LEGIBLE_FONT_PX) return;
      const text = $(el).text().replace(/\s+/g, ' ').trim();
      // Text inside another small element is counted with that one
      if ($(el).parents('[style]').toArray().some((parent) => (inlineSize($(parent).attr('style')) ?? 99) < LEGIBLE_FONT_PX)) return;
      smallChars += text.length;
      small.push({ location: `${el.tagName.toLowerCase()}: "${text.slice(0, 20)}"`, issue: `Font size below ${LEGIBLE_FONT_PX}px`, value: `${size}px` });
    });
    const totalChars = bodyTextWithout($, 'script, style, noscript, template').replace(/\s+/g, ' ').trim().length;

    if (base !== null && base < LEGIBLE_FONT_PX) {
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
    return notMeasured(
      'mobile-font-size',
      'The size text is drawn at is known only once a phone lays the page out: rerun with --render',
      { inlineSmallText: small.length },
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
      return value * 1.333; // 1pt is approximately 1.333px
    case '%':
      return (value / 100) * 16;
    case 'px':
    default:
      return value;
  }
}
