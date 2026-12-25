import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { axeVerdict } from './axe-rules.js';
import { MIN_TARGET_PX, whyZoomedOut, type ContentWidth, type TapTargets } from '../../render/phone-layout.js';

interface SmallTarget {
  /** Element description */
  element: string;
  /** Issue description */
  issue: string;
}

/**
 * Rule: Touch Targets
 *
 * Checks that links and buttons are large enough to tap: 24x24 CSS pixels,
 * the minimum of WCAG 2.2 SC 2.5.8 (Level AA).
 *
 * With a render, the measured answer is used instead. The mobile render's
 * tap-target probe comes first: targets laid out at a phone's width and
 * measured as displayed, held to WCAG 2.2 SC 2.5.8 (24x24 CSS pixels, or
 * spaced so a 24-pixel circle on each touches no other target). Without a mobile render, axe-core's
 * `target-size` on the desktop render, which applies the same criterion.
 * On a page the phone shows zoomed out (no device-width viewport, or content
 * wider than the screen), targets are measured at the size they appear, and
 * the message says why.
 *
 * Without a render, only a target whose own inline style makes it smaller
 * warns; anything else is not measured.
 */
export const touchTargetsRule = defineRule({
  id: 'a11y-touch-targets',
  name: 'Touch Targets',
  description: 'Checks that links and buttons are large enough to tap',
  category: 'a11y',
  weight: 6,
  run: (context: AuditContext) => {
    // Laid out at a phone's width, where tap targets matter
    const phone = judgePhoneTargets(context);
    if (phone) return phone;

    // Rendered with axe: laid-out target sizes, not sizing hints in the source
    const measured = axeVerdict(context, 'a11y-touch-targets', 'target-size', 'touch target size');
    if (measured) return measured;

    // Without a layout only a size written on the target itself is certain:
    // an 18px icon usually sits in a larger padded link
    const { $ } = context;
    const issues: SmallTarget[] = [];
    $('a[href][style], button[style], [role="button"][style], [role="link"][style]').each((_, el) => {
      const $el = $(el);
      const style = $el.attr('style') ?? '';
      if (/padding/i.test(style)) return;
      const sizes = [...style.matchAll(/(?<![-\w])(width|height)\s*:\s*(\d+(?:\.\d+)?)px/gi)];
      const small = sizes.find((match) => parseFloat(match[2]) > 0 && parseFloat(match[2]) < MIN_TARGET_PX);
      if (!small) return;
      const id = $el.attr('id');
      const text = $el.text().trim().slice(0, 20);
      const tag = el.tagName.toLowerCase();
      issues.push({ element: id ? `${tag}#${id}` : text ? `${tag}: "${text}"` : tag, issue: `${small[1].toLowerCase()}: ${small[2]}px` });
    });

    if (issues.length === 0) {
      return notMeasured(
        'a11y-touch-targets',
        'The size of a tap target is known only once a phone lays the page out: rerun with --render',
        undefined,
        'needs-render'
      );
    }

    return warn('a11y-touch-targets', `${issues.length} tap target(s) are sized under ${MIN_TARGET_PX}px by their own style`, {
      issues: issues.slice(0, 10),
      totalIssues: issues.length,
      recommendation: `Make every tap target at least ${MIN_TARGET_PX}x${MIN_TARGET_PX} CSS pixels; 44x44 is comfortable.`,
      wcagReference: 'WCAG 2.2 SC 2.5.8 Target Size (Minimum, Level AA): 24x24',
    });
  },
});

/**
 * Tap targets as the mobile render laid them out, when it ran; null
 * otherwise, so the rule falls back to axe or the source.
 */
function judgePhoneTargets(context: AuditContext): RuleResult | null {
  const taps = context.mobileProbes?.['tapTargets'] as TapTargets | undefined;
  if (!taps || typeof taps.checked !== 'number' || typeof taps.crowded !== 'number') return null;

  const details = {
    measured: 'phone-width render',
    checked: taps.checked,
    undersized: taps.undersized,
    crowded: taps.crowded,
    examples: taps.examples,
    ...(typeof taps.zoom === 'number' && { zoom: taps.zoom }),
    wcagReference: `WCAG 2.2 SC 2.5.8 Target Size (Minimum, Level AA): ${MIN_TARGET_PX}x${MIN_TARGET_PX} CSS pixels, or enough space around`,
  };
  if (taps.crowded > 0) {
    const first = taps.examples[0];
    const example = first ? `, such as ${first.element} (${first.width}x${first.height}px)` : '';
    const cause = whyZoomedOut(taps.zoom, context.mobileProbes?.['contentWidth'] as ContentWidth | undefined);
    const zoomed = cause ? ` (${cause})` : '';
    return fail(
      'a11y-touch-targets',
      `${taps.crowded} tap target(s) at a phone's width are smaller than ${MIN_TARGET_PX}x${MIN_TARGET_PX}px with another target too close${zoomed}${example}`,
      details
    );
  }
  return pass(
    'a11y-touch-targets',
    `All ${taps.checked} tap target(s) at a phone's width are at least ${MIN_TARGET_PX}x${MIN_TARGET_PX}px or have room around them`,
    details
  );
}
