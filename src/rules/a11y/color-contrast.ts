import type { AuditContext } from '../../types.js';
import { defineRule, warn, notMeasured } from '../define-rule.js';
import { axeVerdict } from './axe-rules.js';
import { counted } from '../count.js';
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';

/** The class WordPress gives a block with a background colour: `has-dark-background-color`. `has-background` alone names none */
const WP_BACKGROUND = /(?:^|\s)has-[\w-]+-background-color(?:\s|$)/;

interface ContrastIssue {
  /** Element selector/description */
  element: string;
  /** Issue description */
  issue: string;
}

/**
 * Rule: Color Contrast
 *
 * Checks for potential color contrast issues by analyzing inline styles
 * and CSS classes that may indicate low contrast combinations.
 *
 * Note: Full WCAG contrast ratio calculation requires visual rendering.
 * This rule provides heuristic detection based on:
 * - Inline color/background-color styles with similar values
 * - Known problematic color combinations
 * - Text on background images without fallback
 */
export const colorContrastRule = defineRule({
  id: 'a11y-color-contrast',
  name: 'Color Contrast',
  description: 'Checks for potential color contrast issues',
  category: 'a11y',
  weight: 8,
  run: (context: AuditContext) => {
    // Rendered with axe: computed colours, not inline-style guesses
    const measured = axeVerdict(context, 'a11y-color-contrast', 'color-contrast', 'colour contrast');
    if (measured) return measured;

    const { $ } = context;

    const issues: ContrastIssue[] = [];

    // The checks below read inline styles only. A page coloured entirely from
    // stylesheets gives them nothing to examine, and a pass would vouch for
    // contrast nobody measured.
    const examined = $('[style*="color"], [style*="background-image"]').length;
    if (examined === 0) {
      return notMeasured(
        'a11y-color-contrast',
        'No inline colours to check; contrast set in stylesheets needs a rendered check',
        undefined,
        'needs-render'
      );
    }

    // Check for text elements with inline styles that may have low contrast
    $('[style*="color"]').each((_, el) => {
      const $el = $(el);
      const style = $el.attr('style') || '';

      // Extract color values
      const colorMatch = style.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
      const bgMatch = style.match(/background(?:-color)?\s*:\s*([^;]+)/i);

      if (colorMatch && bgMatch) {
        const color = colorMatch[1].trim().toLowerCase();
        const bg = bgMatch[1].trim().toLowerCase();

        // Check for obviously problematic combinations
        if (isLowContrastPair(color, bg)) {
          const tag = el.tagName?.toLowerCase() || 'element';
          const id = $el.attr('id');
          const selector = id ? `${tag}#${id}` : tag;

          issues.push({
            element: selector,
            issue: `Potential low contrast: ${color} on ${bg}`,
          });
        }
      }
    });

    // Check for light gray text (common issue)
    $('[style*="color"]').each((_, el) => {
      const $el = $(el);
      const style = $el.attr('style') || '';
      const colorMatch = style.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);

      if (colorMatch) {
        const color = colorMatch[1].trim().toLowerCase();
        const behind = isLightGray(color) ? inlineBackground($, el as Element) : null;
        const text = parseColor(color);
        // On a dark block light grey is the readable choice: 4.5:1 is enough for text of any size
        if (isLightGray(color) && !(behind && text && contrastRatio(text, behind) >= 4.5)) {
          const text = $el.text().trim();
          if (text.length > 0 && text.length < 100) {
            issues.push({
              element: `Text: "${text.slice(0, 30)}..."`,
              issue: `Light gray text (${color}) may have insufficient contrast`,
            });
          }
        }
      }
    });

    // Check for text on background images without fallback color
    $('[style*="background-image"]').each((_, el) => {
      const $el = $(el);
      const style = $el.attr('style') || '';
      const text = $el.text().trim();

      // A gradient is drawn from colours, and `none` draws nothing
      const image = /background-image\s*:([^;]*(?:\([^)]*\)[^;]*)*)/i.exec(style)?.[1] ?? '';
      const drawn = image.trim().toLowerCase() === 'none' || (/gradient\(/i.test(image) && !/(?:url|image-set|var|element|cross-fade|paint)\(/i.test(image));

      if (text.length > 0 && !drawn && !style.includes('background-color') && !WP_BACKGROUND.test($el.attr('class') ?? '')) {
        const tag = el.tagName?.toLowerCase() || 'element';
        issues.push({
          element: tag,
          issue: 'Text on background image without fallback background-color',
        });
      }
    });

    if (issues.length === 0) {
      // Most text takes its colours from stylesheets: a pass would vouch for them
      return notMeasured(
        'a11y-color-contrast',
        'The inline colours show no problem; contrast set in stylesheets needs a rendered check',
        { inlineStylesRead: examined, note: 'Full WCAG contrast checking requires visual rendering' },
        'needs-render'
      );
    }

    return warn('a11y-color-contrast', `Found ${counted(issues.length, 'potential contrast issue')}`, {
      issues: issues.slice(0, 10),
      totalIssues: issues.length,
      note: 'These are heuristic detections; verify with a visual contrast checker',
    });
  },
});

/**
 * Check if two colors are a known low-contrast pair
 */
function isLowContrastPair(color: string, bg: string): boolean {
  const a = parseColor(color);
  const z = parseColor(bg);
  // 3:1 is the floor for large text; under it no text size passes
  if (a && z) return contrastRatio(a, z) < 3;

  // Normalize colors
  const c = normalizeColor(color);
  const b = normalizeColor(bg);

  // Known problematic pairs
  const lowContrastPairs = [
    ['white', 'white'],
    ['black', 'black'],
    ['gray', 'gray'],
    ['lightgray', 'white'],
    ['silver', 'white'],
    ['yellow', 'white'],
    ['cyan', 'white'],
    ['lime', 'white'],
    ['darkgray', 'black'],
    ['navy', 'black'],
    ['darkblue', 'black'],
  ];

  for (const [a, b2] of lowContrastPairs) {
    if ((c.includes(a) && b.includes(b2)) || (c.includes(b2) && b.includes(a))) {
      return true;
    }
  }

  return false;
}

/**
 * Check if color is a light gray that may have contrast issues
 */
function isLightGray(color: string): boolean {
  const c = color.toLowerCase();

  // Named light grays
  if (['lightgray', 'lightgrey', 'silver', 'gainsboro'].includes(c)) {
    return true;
  }

  // Light gray: all components similar and over 150. White and near-white are
  // left out: nobody sets them on white, they are the text of a dark block
  const rgb = parseColor(c);
  if (!rgb) return false;
  const [r, g, b] = rgb;
  return Math.abs(r - g) < 20 && Math.abs(g - b) < 20 && r > 150 && r < 240;
}

const OPAQUE_NAMES: Record<string, [number, number, number]> = { black: [0, 0, 0], white: [255, 255, 255] };

/** Colour values that let what is behind an element show through */
const SEE_THROUGH = /^(?:none|transparent|initial|unset|rgba\([^)]*,\s*0?\.?0+\s*\))$/i;

/**
 * The background an element's text stands on, when the markup says it: the
 * nearest inline colour, or a table's `bgcolor`. Null when nothing says it,
 * and when a class on the way could set another one.
 */
function inlineBackground($: CheerioAPI, el: Element): [number, number, number] | null {
  for (const node of [el, ...$(el).parents().toArray()] as Element[]) {
    const stated = (node.attribs['style'] ?? '').match(/(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/gi)?.at(-1);
    const value = stated?.slice(stated.indexOf(':') + 1).replace(/!important/i, '').trim();
    if (/background-image/i.test(node.attribs['style'] ?? '')) return null;
    if (value && !SEE_THROUGH.test(value)) return OPAQUE_NAMES[value.toLowerCase()] ?? parseColor(value);
    if (value) continue;
    if (node.attribs['class']?.trim()) return null;
    if (node.attribs['bgcolor']) return parseColor(node.attribs['bgcolor']);
  }
  return null;
}

/** An opaque `#rgb`, `#rrggbb` or `rgb()` colour, or null */
function parseColor(value: string): [number, number, number] | null {
  const hex = value.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex;
    return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)) as [number, number, number];
  }
  const rgb = value.trim().match(/^rgb\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*\)$/i);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

/** WCAG 2 contrast ratio of two colours */
function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const luminance = (rgb: number[]) => {
    const [r, g, bl] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

function normalizeColor(color: string): string {
  return color.toLowerCase().replace(/\s+/g, '');
}
