import type { AuditContext } from '../../types.js';
import { defineRule, warn, notMeasured } from '../define-rule.js';
import { axeVerdict } from './axe-rules.js';
import { counted } from '../count.js';
import { ownDeclarations } from '../mobile/markup.js';
import { FOR_SCREEN_READERS, NOT_ON_PAGE, hiddenByClass, isInvisible, isOffPage, shownText, visibleText } from './visible-text.js';
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';

/** Whether every layer of a `background-image` is a gradient; the colours inside one may be `var(--accent)` */
function onlyGradients(image: string): boolean {
  let depth = 0;
  const layers = [...image.matchAll(/([\w-]*)\(|\)/g)].flatMap(([text, name]) => (text === ')' ? (depth--, []) : depth++ === 0 ? [name!] : []));
  return layers.length > 0 && layers.every((name) => /gradient$/i.test(name));
}

/** The class WordPress gives a block with a background colour: `has-dark-background-color`. `has-background` alone names none */
const WP_BACKGROUND = /(?:^|\s)has-[\w-]+-background-color(?:\s|$)/;

/** The classes by which Bootstrap gives a background colour: `bg-light`, `bg-primary-subtle`, `text-bg-dark` */
const BOOTSTRAP_BACKGROUND = /(?:^|\s)(?:text-)?bg-(?:primary|secondary|success|danger|warning|info|light|dark|white|black|body)(?:-subtle)?(?:\s|$)/;

const COLOUR = /(?:^|;)\s*color\s*:\s*([^;]+)/gi;
const BACKGROUND = /(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/gi;
const IMPORTANT = /!\s*important/i;
/** A notation for screens with more colours. Written after a plain value, it is the same colour again, and the plain one is for older browsers */
const WIDE_COLOUR = /^\s*(?:color|lab|lch|oklab|oklch)\(/i;

/** The value a style attribute ends up with: of two declarations the later one holds, and one marked important before both */
function declared(style: string, property: RegExp): string | undefined {
  const all = [...style.matchAll(property)].map(([, value]) => value!);
  const plain = all.filter((value) => !WIDE_COLOUR.test(value));
  const values = plain.length > 0 ? plain : all;
  return (values.filter((value) => IMPORTANT.test(value)).at(-1) ?? values.at(-1))?.replace(IMPORTANT, '').trim().toLowerCase();
}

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
/** A utility class that names a colour: `bg-violet-800`, `bg-[#1a1a2e]`; `bg-center` is none */
const TAILWIND_BACKGROUND = /(?:^|\s)bg-(?:[a-z]+-(?:50|[1-9]00|950)|black|white|\[#[0-9a-f]{3,8}\])(?:\/\d+)?(?:\s|$)/i;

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

    const external = $('link[rel~="stylesheet" i]').length > 0;

    // Check for text elements with inline styles that may have low contrast
    $('[style*="color"]').each((_, el) => {
      const $el = $(el);
      const style = $el.attr('style') || '';

      const color = declared(style, COLOUR);
      const bg = declared(style, BACKGROUND);

      if (color && bg && seenText($, el as Element) !== '') {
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

    /** Light grey text on a colour only a stylesheet can say: on a dark block it is the readable choice */
    const unknownBehind: string[] = [];

    // Check for light gray text (common issue)
    $('[style*="color"]').each((_, el) => {
      const $el = $(el);
      const color = declared($el.attr('style') || '', COLOUR);

      if (color) {
        const behind = isLightGray(color) ? inlineBackground($, el as Element) : null;
        const text = colorOf(color);
        // On a dark block light grey is the readable choice: 4.5:1 is enough for text of any size
        if (isLightGray(color) && !(behind && text && contrastRatio(text, behind) >= 4.5)) {
          const text = seenText($, el as Element);
          if (text.length > 0 && text.length < 100) {
            if (!behind && external) {
              unknownBehind.push(text.slice(0, 30));
              return;
            }
            issues.push({
              element: `Text: "${text.slice(0, 30)}..."`,
              issue: `Light gray text (${color}) may have insufficient contrast${behind ? '' : "; the page's HTML does not say what colour is behind it"}`,
            });
          }
        }
      }
    });

    // Check for text on background images without fallback color
    $('[style*="background-image"]').each((_, el) => {
      const $el = $(el);
      const style = $el.attr('style') || '';
      const text = seenText($, el as Element);

      // A gradient is drawn from colours, and `none` draws nothing
      const image = /background-image\s*:([^;]*(?:\([^)]*\)[^;]*)*)/i.exec(style)?.[1] ?? '';
      const drawn = /^(?:none|initial|unset|revert|revert-layer)?$/i.test(image.replace(/!\s*important/i, '').trim()) || onlyGradients(image);

      if (text.length > 0 && !drawn && !style.includes('background-color') && !hasOwnFallback($, el as Element) && !WP_BACKGROUND.test($el.attr('class') ?? '') && !BOOTSTRAP_BACKGROUND.test($el.attr('class') ?? '') && !TAILWIND_BACKGROUND.test($el.attr('class') ?? '')) {
        const tag = el.tagName?.toLowerCase() || 'element';
        issues.push({
          element: tag,
          issue:
            external && $el.attr('class')?.trim()
              ? "Text on background image, and the page's HTML gives it no fallback background-color; its stylesheets, not read here, may"
              : 'Text on background image without fallback background-color',
        });
      }
    });

    if (issues.length === 0) {
      // Most text takes its colours from stylesheets: a pass would vouch for them
      return notMeasured(
        'a11y-color-contrast',
        unknownBehind.length > 0
          ? `The page's stylesheets, not read here, set what is behind ${counted(unknownBehind.length, 'light gray text')}; the contrast needs a rendered check`
          : 'No text is clearly too faint in the inline colours: from the source only a pair under 3:1 is reported, where small text needs 4.5:1. That, and contrast set in stylesheets, needs a rendered check',
        {
          inlineStylesRead: examined,
          ...(unknownBehind.length > 0 && { lightTextOnUnknownColour: { count: unknownBehind.length, texts: unknownBehind.slice(0, 5) } }),
          note: 'Full WCAG contrast checking requires visual rendering',
        },
        'needs-render'
      );
    }

    return warn('a11y-color-contrast', `Found ${counted(issues.length, 'potential contrast issue')}`, {
      issues: issues.slice(0, 10),
      totalIssues: issues.length,
      ...(unknownBehind.length > 0 && { lightTextOnUnknownColour: { count: unknownBehind.length, texts: unknownBehind.slice(0, 5) } }),
      note: 'These are heuristic detections; verify with a visual contrast checker',
    });
  },
});

/** Never drawn as words: what hides its text, and the name a drawing or a media element gives to a screen reader */
const NOT_SEEN = `noscript, script, style, template, svg title, svg desc, video, audio, object, option, ${NOT_ON_PAGE}, ${FOR_SCREEN_READERS}`;
/** A control that cannot be used: WCAG 1.4.3 asks no contrast of it */
const INACTIVE = '[disabled], [aria-disabled="true"], [style*="not-allowed"]';
/** The old way to put a picture in the place of words: they are pushed off the page */
const PUSHED_AWAY = /(?:^|;)\s*text-indent\s*:\s*-\d{3,}/i;

/** The text of an element that has a colour on the page; '' for one with no words, whose words nobody sees, or that is switched off */
function seenText($: CheerioAPI, el: Element): string {
  if ($(el).closest(`${NOT_SEEN}, ${INACTIVE}`).length > 0 || isOffPage($, el) || isInvisible($, el) || hiddenByClass($, el) === 'stated') return '';
  if ([el, ...$(el).parents().toArray()].some((node) => PUSHED_AWAY.test(node.attribs['style'] ?? ''))) return '';
  return visibleText(shownText($, el, NOT_SEEN));
}

/**
 * Check if two colors are a known low-contrast pair
 */
function isLowContrastPair(color: string, bg: string): boolean {
  const a = colorOf(color);
  const z = colorOf(bg);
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

/** A colour as numbers, `white`, `black` and an `rgba()` with a full alpha among them */
const colorOf = (value: string): [number, number, number] | null =>
  OPAQUE_NAMES[value.trim().toLowerCase()] ?? parseColor(value.replace(/^\s*rgba\((.*?)[,/]\s*1(?:\.0+)?\s*\)/i, 'rgb($1)'));

/** Colour values that let what is behind an element show through */
const SEE_THROUGH = /^(?:none|transparent|initial|unset|rgba\([^)]*,\s*0?\.?0+\s*\))$/i;

/**
 * The background an element's text stands on, when the markup says it: the
 * nearest inline colour, one the page's own `<style>` gives, or a table's
 * `bgcolor`. Null when nothing says it, and when a class on the way could set
 * another one. The classes a highlighter puts on the lines and words of a
 * `<pre>` do not count: what it draws behind the code is on the `<pre>` itself.
 */
function inlineBackground($: CheerioAPI, el: Element): [number, number, number] | null {
  for (const node of [el, ...$(el).parents().toArray()] as Element[]) {
    const value = declared(node.attribs['style'] ?? '', BACKGROUND);
    if (/background-image/i.test(node.attribs['style'] ?? '')) return null;
    if (value && !SEE_THROUGH.test(value)) return colorOf(value);
    if (value) continue;
    const own = ownBackground($, node);
    if (own && !SEE_THROUGH.test(own)) return colorOf(own);
    if (!own && node.attribs['class']?.trim() && $(node).parents('pre').length === 0) return null;
    if (node.attribs['bgcolor']) return parseColor(node.attribs['bgcolor']);
  }
  return null;
}

/** The backgrounds the page's own `<style>` gives an element, one for each rule that does */
const ownBackgrounds = ($: CheerioAPI, el: Element): string[] =>
  ownDeclarations($, el, /(?:^|;)\s*background(?:-color)?\s*:/i).flatMap((body) => [...body.matchAll(BACKGROUND)].slice(-1).map(([, value]) => plainValue($, el, value!)));

/** The one they agree on, or null: which rule wins where they differ is not worked out here */
function ownBackground($: CheerioAPI, el: Element): string | null {
  const stated = new Set(ownBackgrounds($, el));
  return stated.size === 1 ? [...stated][0]! : null;
}

/** A value without `!important`, and a `var(--name)` as the page's own CSS or a style attribute around the element sets it */
function plainValue($: CheerioAPI, el: Element, value: string): string {
  const written = value.replace(/!\s*important/i, '').trim();
  const name = /^var\(\s*(--[\w-]+)\s*\)$/.exec(written)?.[1];
  if (!name) return written;
  const sets = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`);
  for (const node of [el, ...$(el).parents().toArray()] as Element[]) {
    const found = [node.attribs['style'] ?? '', ...ownDeclarations($, node, sets).reverse()].map((body) => sets.exec(body)?.[1]).find(Boolean);
    if (found) return found.trim();
  }
  return written;
}

/** A colour in a `background`, whatever else it holds */
const HAS_COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch|lab)a?\(|^[a-z]+$/i;

/** Whether the page's own `<style>` gives the colour that shows until a background image has loaded */
const hasOwnFallback = ($: CheerioAPI, el: Element): boolean =>
  ownBackgrounds($, el).some((value) => !SEE_THROUGH.test(value) && HAS_COLOUR.test(value.replace(/url\([^)]*\)/gi, '')));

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
