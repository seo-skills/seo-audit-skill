/**
 * Whether CSS the page itself shows holds an image's place while it loads,
 * and about how large it is drawn.
 *
 * Read: the image's `style`, the page's `<style>` blocks, and the class names
 * of Tailwind CSS and Bootstrap (`class-names.ts`), which say what an external
 * stylesheet does without a request for it. Nothing else of an external
 * stylesheet is known, so an image only it sizes counts as unsized.
 *
 * All three go through one cascade, worked out for each of {@link SCREENS}: a
 * `height: auto` that wins over `h-64`, or only from `lg:` up, takes the hold
 * back there, and a copy of an image that `lg:hidden` hides is not judged on
 * the screens it is not on.
 */
import type { CheerioAPI } from 'cheerio';
import { isTag, type Element } from 'domhandler';
import { statedSlot } from '../../crawler/image-candidates.js';
import { drawnStyles, scopeOf, type StyleScope } from '../../pages/page-styles.js';
import { ALWAYS, both, classDeclarations, frameworkNames, frameworksOf, type Property, type When } from './class-names.js';

/**
 * Widths judged, in CSS pixels: one between each two breakpoints of Tailwind
 * (640, 768, 1024, 1280, 1536) and Bootstrap (576, 768, 992, 1200, 1400), so a
 * change at any of them, or at 480 or 1920, is seen.
 */
const SCREENS = [360, 600, 700, 800, 1000, 1100, 1240, 1300, 1440, 1700, 2000] as const;
/** The two a first view is estimated on */
const VIEWS = { laptop: 1440, phone: 360 } as const;
export type View = keyof typeof VIEWS;

interface Declaration {
  property: Property;
  value: string;
  important: boolean;
}

interface SizeRule {
  selector: string;
  when: When;
  declarations: Declaration[];
  specificity: number;
  order: number;
  /** The shadow root the rule is written in, which it does not reach out of */
  scope: StyleScope;
}

/** A page's rules that set a size or a position, by what the selector's last part asks of the element */
type SizeRules = Map<string, SizeRule[]>;

const PROPERTIES = 'width|height|min-height|aspect-ratio|position|display|inset|top|bottom|overflow|flex-direction|flex-flow|flex-wrap|align-items|align-self';
const SIZING = new RegExp(`(?:^|[;{\\s])(?:${PROPERTIES})\\s*:`, 'i');
const DECLARATION = new RegExp(`(?:^|;)\\s*(${PROPERTIES})\\s*:\\s*([^;]+)`, 'gi');

function declarationsOf(text: string): Declaration[] {
  return [...text.matchAll(DECLARATION)].map(([, property, value]) => ({
    property: property!.toLowerCase() as Property,
    value: value!.replace(/!\s*important\s*$/i, '').trim().toLowerCase(),
    important: /!\s*important\s*$/i.test(value!),
  }));
}

/** At-rules around rules that apply on every screen */
const UNCONDITIONAL = /^@(?:layer\b|media\s+(?:all|screen)\s*$)/i;
const CONDITIONAL = /^@(?:media|supports|container)\b/i;

/**
 * The screens a list of media queries names, or null for paper alone. A list
 * applies where one of its queries does: `screen, print` is every screen.
 */
function screensOf(list: string): When | null {
  const each = list.split(',').filter((query) => !/^\s*(?:only\s+)?print\b/i.test(query)).map(screensOfQuery);
  if (each.length <= 1) return each[0] ?? null;
  return each.includes(ALWAYS) ? ALWAYS : { ...ALWAYS, maybe: true };
}

/** The screens one media query names by their width; `maybe` where it asks for anything else */
function screensOfQuery(query: string): When {
  let when = ALWAYS;
  for (const part of query.trim().toLowerCase().split(/\s+and\s+/)) {
    if (/^(?:only\s+)?(?:screen|all)$/.test(part)) continue;
    const [, side, name, sign, length, unit] = /^\(\s*(?:(min|max)-width\s*:|(width)\s*([<>]=?))\s*([\d.]+)(px|r?em)\s*\)$/.exec(part) ?? [];
    if (!length) return { ...when, maybe: true };
    const limit = Number(length) * (unit === 'px' ? 1 : 16);
    const least = side === 'min' || (name !== undefined && sign!.startsWith('>'));
    when = both(when, least ? { ...ALWAYS, min: limit } : { ...ALWAYS, max: limit });
  }
  return when;
}

const conditionOf = (prelude: string): When | null => {
  const media = /^@media\b(.*)$/is.exec(prelude);
  return media ? screensOf(media[1]!) : { ...ALWAYS, maybe: true };
};

/** One selector of a rule, with the specificity its place in the stylesheet gives it */
interface Selector {
  text: string;
  specificity: number;
}

/** The selectors of a rule's prelude, each with those of the rules it is nested in; worked out when asked, for most rules set no size */
type Selectors = () => Selector[];

const outermost = (prelude: string): Selector[] =>
  selectorsOf(prelude).map((written) => ({ text: written.trim(), specificity: specificityOf(written.trim()) }));

/**
 * The selectors of a rule written inside another one (CSS Nesting Module Level
 * 1): `&` is an element the outer rule matches, and a selector without it is
 * about what is inside one. `&` counts as much as the most specific of the
 * outer selectors, whichever of them matched.
 */
function nested(prelude: string, outer: Selector[]): Selector[] {
  const around = outer.filter(({ text }) => text !== '');
  if (around.length === 0) return [];
  const most = Math.max(...around.map(({ specificity }) => specificity));
  return selectorsOf(prelude).flatMap((written) => {
    const inner = written.trim();
    // `&-title` is Sass, which no browser reads; an `&` in quotes or after a backslash is a character
    if (inner === '' || /&[\w-]|["'\\][^"']*&/.test(inner)) return [];
    const relative = inner.includes('&') ? inner : `& ${inner}`;
    const times = relative.split('&').length - 1;
    const text =
      around.length === 1 && times === 1 && relative.startsWith('&')
        ? around[0]!.text + relative.slice(1)
        : relative.replaceAll('&', () => `:is(${around.map(({ text }) => text).join(', ')})`);
    return [{ text, specificity: specificityOf(relative.replaceAll('&', '')) + times * most }];
  });
}

/** Every style rule of `css` that sets a size, in source order */
function readRules(css: string, within: When, add: (selectors: Selector[], declarations: Declaration[], when: When) => void): void {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  // What each open brace belongs to: a rule's selector, a group of rules, or something to pass over
  const open: Array<{ selectors: Selectors | null; skipped: boolean; when: When }> = [];
  const mark = /[{};]|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g;
  let from = 0;
  let own = '';
  const flush = () => {
    const at = open[open.length - 1];
    if (at?.selectors && !at.skipped && SIZING.test(own)) add(at.selectors(), declarationsOf(own), at.when);
    own = '';
  };
  for (let match = mark.exec(text); match; match = mark.exec(text)) {
    const token = match[0];
    if (token === ';') {
      own += text.slice(from, match.index + 1);
      from = match.index + 1;
    } else if (token === '{') {
      const prelude = text.slice(from, match.index).trim();
      from = match.index + 1;
      flush();
      const at = open[open.length - 1];
      const inherited = { selectors: at?.selectors ?? null, skipped: at?.skipped ?? false, when: at?.when ?? within };
      if (!prelude.startsWith('@')) {
        const outer = inherited.selectors;
        let read: Selector[] | undefined;
        open.push({ ...inherited, selectors: () => (read ??= outer ? nested(prelude, outer()) : outermost(prelude)) });
      } else if (UNCONDITIONAL.test(prelude)) open.push(inherited);
      else {
        const when = CONDITIONAL.test(prelude) ? conditionOf(prelude) : null;
        open.push(when ? { ...inherited, when: both(inherited.when, when) } : { ...inherited, skipped: true });
      }
    } else if (token === '}') {
      own += text.slice(from, match.index);
      from = match.index + 1;
      flush();
      open.pop();
    }
  }
}

/** `text` cut at top-level commas */
function selectorsOf(prelude: string): string[] {
  if (!/[([]/.test(prelude)) return prelude.split(',');
  const parts = [''];
  let depth = 0;
  for (const char of prelude) {
    if (char === '(' || char === '[') depth++;
    else if (char === ')' || char === ']') depth--;
    if (char === ',' && depth === 0) parts.push('');
    else parts[parts.length - 1] += char;
  }
  return parts;
}

/** The part of a selector that names the element itself: `img.logo` of `.header > img.logo` */
const SUBJECT = /(?:\\.|\[[^\]]*\]|\((?:[^()]|\([^()]*\))*\)|[^\s>+~\\[(])+$/;
/** States and generated boxes, which say nothing about the image at rest */
const NOT_AT_REST = /::|:(?:hover|focus|active|visited|target|before|after|checked|disabled|focus-within|focus-visible)\b/i;

const unescaped = (name: string): string => name.replace(/\\(.)/g, '$1');

/** Longer than any selector a person or a tool writes for an image */
const MAX_SELECTOR = 1000;

function keyOf(selector: string): string | null {
  if (NOT_AT_REST.test(selector.replace(/\\./g, ''))) return null;
  const subject = (SUBJECT.exec(selector)?.[0] ?? '').replace(/\[[^\]]*\]|:[\w-]+(?:\((?:[^()]|\([^()]*\))*\))?/g, (part, at: number, all: string) => (all[at - 1] === '\\' ? part : ''));
  const named = /([.#])((?:\\.|[\w-]|[^\x00-\x7f])+)/.exec(subject);
  if (named) return named[1] + unescaped(named[2]!);
  const tag = /^[a-z][\w-]*/i.exec(subject)?.[0].toLowerCase();
  return tag ?? '*';
}

/** Ids, then classes, attributes and pseudo-classes, then tags */
function specificityOf(selector: string): number {
  const bare = selector.replace(/\\./g, '_').replace(/:where\([^)]*\)/g, '');
  const count = (pattern: RegExp) => bare.match(pattern)?.length ?? 0;
  return count(/#[\w-]/g) * 10_000 + count(/\.[\w-]|\[|:(?!:|not\b|is\b)[\w-]/g) * 100 + count(/(?:^|[\s>+~(])[a-z]/gi);
}

function sizeRules($: CheerioAPI): SizeRules {
  const rules: SizeRules = new Map();
  let order = 0;
  for (const el of drawnStyles($)) {
    const media = (el.attribs['media'] ?? '').trim().toLowerCase();
    const screens = media === '' ? ALWAYS : screensOf(media);
    if (!screens || $(el).closest('noscript').length > 0) continue;
    const scope = scopeOf($, el);
    readRules($(el).text(), screens, (selectors, declarations, when) => {
      order++;
      for (const { text: selector, specificity } of selectors) {
        const key = selector && selector.length <= MAX_SELECTOR && keyOf(selector);
        if (!key) continue;
        const rule = { selector, when, declarations, specificity, order, scope };
        const known = rules.get(key);
        if (known) known.push(rule);
        else rules.set(key, [rule]);
      }
    });
  }
  return rules;
}

const known = new WeakMap<CheerioAPI, SizeRules>();
function rulesOf($: CheerioAPI): SizeRules {
  let rules = known.get($);
  if (!rules) known.set($, (rules = sizeRules($)));
  return rules;
}

const classesOf = (el: Element): string[] => (el.attribs['class'] ?? '').split(/\s+/).filter(Boolean);

interface Applied extends Declaration {
  when: When;
  /** Importance, where it is written, specificity, order: the greatest wins */
  rank: [number, number, number, number];
  /** Read from a class name alone */
  named: boolean;
}

/** A class rule's own specificity; one of the page's own of the same wins, for a framework's sheet is often in a layer */
const CLASS_RANK = 100;

/** Everything known to apply to elements, weakest first */
const applied = new WeakMap<Element, Applied[]>();

function appliedTo($: CheerioAPI, el: Element, style = el.attribs['style']): Applied[] {
  const known = applied.get(el);
  if (known) return known;
  const found: Applied[] = [];
  const rules = rulesOf($);
  const names = classesOf(el);
  const keys = rules.size === 0 ? [] : [el.name, '*', ...names.map((name) => `.${name}`), ...(el.attribs['id'] ? [`#${el.attribs['id']}`] : [])];
  const around = keys.length > 0 ? scopeOf($, el) : null;
  for (const key of new Set(keys)) {
    for (const { selector, when, declarations, specificity, order, scope } of rules.get(key) ?? []) {
      if (scope !== around) continue;
      if (selector !== key) {
        try {
          if (!$(el).is(selector)) continue;
        } catch {
          // A selector this parser does not know
          continue;
        }
      }
      for (const declaration of declarations) found.push({ ...declaration, when, named: false, rank: [declaration.important ? 1 : 0, 0, specificity, order] });
    }
  }
  for (const { order, ...declaration } of classDeclarations(names, frameworksOf($))) {
    found.push({ ...declaration, named: true, rank: [declaration.important ? 1 : 0, 0, CLASS_RANK, order - 100_000] });
  }
  for (const declaration of declarationsOf(style ?? '')) found.push({ ...declaration, when: ALWAYS, named: false, rank: [declaration.important ? 1 : 0, 1, 0, 0] });
  found.sort((a, b) => above(a.rank, b.rank));
  applied.set(el, found);
  return found;
}

const above = (a: number[], b: number[]): number => a.map((value, i) => value - b[i]!).find((difference) => difference !== 0) ?? 0;

type Value = string | undefined;

/**
 * What a property can be on a screen `width` wide: one value, or several where
 * something but the width decides. Two class names of one framework that say
 * different things leave both, for their order in its stylesheet is not known.
 */
function valuesAt(declarations: readonly Applied[], property: Property, width: number, named: boolean): Value[] {
  let values: Value[] = [undefined];
  let last: Applied | null = null;
  for (const declaration of declarations) {
    if (declaration.property !== property || (declaration.named && !named)) continue;
    const { when } = declaration;
    if (width < when.min || width > when.max) continue;
    if (when.maybe || (last?.named && declaration.named && above(last.rank, declaration.rank) === 0)) values.push(declaration.value);
    else values = [declaration.value];
    last = declaration;
  }
  return values;
}

const UNITS = '(?:px|r?em|[sld]?v[wh]|vmin|vmax|ch|ex|cm|mm|in|pt|pc)';
const FIXED = new RegExp(`^(?:0|[\\d.]+${UNITS}|(?:calc|min|max|clamp)\\((?:(?!%|var\\(|auto|content)[^;])+\\))$`);
/** A length no parent has a say in */
const isFixed = (value: Value): boolean => value !== undefined && FIXED.test(value);
const isShare = (value: Value): boolean => value !== undefined && /^[\d.]+%$/.test(value);
/** A length known before the image is: of the parent's width, which no image decides */
const isWidth = (value: Value): boolean => isFixed(value) || isShare(value) || /^(?:calc|min|max|clamp)\((?:(?!var\(|auto|content)[^;])*\)$/.test(value ?? '');
const isRatio = (value: Value): boolean => /\d/.test(value ?? '');
const isPlaced = (value: Value): boolean => value === 'absolute' || value === 'fixed';
const isLength = (value: Value): boolean => value !== undefined && /^-?[\d.]+(?:%|[a-z]+)?$/.test(value);

/** One element on one screen; `named` when class names count */
class At {
  constructor(
    private readonly $: CheerioAPI,
    private readonly width: number,
    private readonly named: boolean
  ) {}

  values(el: Element, property: Property): Value[] {
    return valuesAt(appliedTo(this.$, el), property, this.width, this.named);
  }

  all(el: Element, property: Property, test: (value: Value) => boolean): boolean {
    return this.values(el, property).every(test);
  }

  /** Laid over its positioned parent from top to bottom, so nothing in it decides its height */
  private spans(el: Element): boolean {
    if (!this.all(el, 'position', isPlaced)) return false;
    const side = (property: 'top' | 'bottom') => this.all(el, property, (value) => isLength(value) || (value === undefined && this.all(el, 'inset', isLength)));
    return side('top') && side('bottom');
  }

  /** A child a flex row stretches to its own height: as tall as the row, whatever is in it */
  private stretched(el: Element, row: Element): boolean {
    return (
      this.all(row, 'display', (value) => value === 'flex' || value === 'inline-flex') &&
      this.all(row, 'flex-direction', (value) => value === undefined || value.startsWith('row')) &&
      this.all(row, 'flex-flow', (value) => value === undefined || value === 'row' || value === 'nowrap') &&
      this.all(row, 'flex-wrap', (value) => value === undefined || value === 'nowrap') &&
      this.all(row, 'align-items', (value) => value === undefined || value === 'stretch' || value === 'normal') &&
      this.all(el, 'align-self', (value) => value === undefined || value === 'auto' || value === 'stretch') &&
      this.all(el, 'height', (value) => value === undefined || value === 'auto') &&
      this.all(el, 'position', (value) => !isPlaced(value))
    );
  }

  /** Whether an element's height is known without what is in it, so that `height: 100%` inside it is too */
  definite(el: Element | null, depth = 0): boolean {
    if (!el || depth > MAX_PARENTS) return false;
    if (this.all(el, 'height', isFixed) || this.spans(el)) return true;
    const parent = el.parent && isTag(el.parent) ? el.parent : null;
    if (this.all(el, 'height', isShare)) return this.definite(parent, depth + 1);
    if (this.all(el, 'aspect-ratio', isRatio) && this.all(el, 'height', (value) => value === undefined || value === 'auto')) return true;
    return parent !== null && this.stretched(el, parent) && this.definite(parent, depth + 1);
  }

  /** Whether an element's width is known without what is in it: a length, or that of the block it fills */
  private hasOwnWidth(el: Element): boolean {
    if (this.all(el, 'width', isWidth)) return true;
    const parent = el.parent && isTag(el.parent) ? el.parent : null;
    return (
      this.all(el, 'width', (value) => value === undefined || value === 'auto') &&
      this.all(el, 'position', (value) => !isPlaced(value)) &&
      this.all(el, 'display', (value) => (value === undefined ? BLOCKS.has(el.name) : /^(?:block|flex|grid|flow-root)$/.test(value))) &&
      parent !== null &&
      this.all(parent, 'display', (value) => value === undefined || !value.includes('flex'))
    );
  }

  /**
   * Whether the image stands alone in a box that is as large before the file is
   * there as after it, and cuts off what is larger: `aspect-ratio: 3/4; overflow: hidden`
   */
  private boxed(el: Element): boolean {
    let box = el.parent;
    for (let depth = 0; depth < BOX_DEPTH && box && isTag(box); depth++, box = box.parent) {
      if (this.$(box).text().trim() !== '' || this.$(box).find('img').length !== 1) return false;
      if (this.all(box, 'overflow', (value) => value === 'hidden' || value === 'clip') && this.definite(box) && this.hasOwnWidth(box)) return true;
    }
    return false;
  }

  /** Which sides of the image's place wait for its file; none when it takes the same place before and after */
  unknown(el: Element, attribute: Attribute): Sides {
    if (this.all(el, 'position', isPlaced)) return NONE;
    // An attribute is a size CSS may still replace
    const known = (name: 'width' | 'height', test: (value: Value) => boolean) => this.all(el, name, (value) => test(value ?? attributeSize(attribute(name))));
    const parent = el.parent && isTag(el.parent) ? el.parent : null;
    const width = known('width', isWidth);
    // One that fills its parent has a height when the parent has one without the image
    const height = known('height', isFixed) || (known('height', isShare) && this.definite(parent));
    if ((width || height) && this.all(el, 'aspect-ratio', isRatio)) return NONE;
    if ((!width || !height) && this.boxed(el)) return NONE;
    return { width: !width, height: !height };
  }

  /** About how many pixels an element is drawn at, or null when what is read does not say */
  size(el: Element, side: 'width' | 'height', attribute: Attribute = (name) => (el.name === 'img' ? el.attribs[name] : undefined), depth = 0): number | null {
    if (depth > MAX_PARENTS) return null;
    const parent = el.parent && isTag(el.parent) ? el.parent : null;
    const around = () => (parent ? this.size(parent, side, undefined, depth + 1) : null);
    const [css] = this.values(el, side).slice(-1);
    const value = css ?? attributeSize(attribute(side));
    const own = pixelsOf(value, this.width);
    if (own !== null) return own;
    if (isShare(value)) {
      const outer = around();
      return outer === null ? null : (outer * parseFloat(value!)) / 100;
    }
    const other = side === 'width' ? 'height' : 'width';
    const [ratio] = this.values(el, 'aspect-ratio').slice(-1);
    const [, a, b = '1'] = /^([\d.]+)(?:\s*\/\s*([\d.]+))?$/.exec(ratio ?? '') ?? [];
    const across = a ? pixelsOf(this.values(el, other).slice(-1)[0], this.width) : null;
    if (across !== null) return side === 'width' ? (across * Number(a)) / Number(b) : (across * Number(b)) / Number(a);
    if (el.name === 'img') return null;
    if (side === 'height' ? this.spans(el) || (parent && this.stretched(el, parent)) : this.all(el, 'position', isPlaced) && this.all(el, 'inset', isLength)) return around();
    return null;
  }
}

/** Sides of an image's place, true where nothing says how long it is */
export interface Sides {
  width: boolean;
  height: boolean;
}
const NONE: Sides = { width: false, height: false };

type Attribute = (name: 'width' | 'height') => string | undefined;

/** A `width` or `height` attribute as the CSS length a browser makes of it; "auto" is none */
function attributeSize(written: string | undefined): Value {
  const [, number, percent] = /^\s*(\d+(?:\.\d+)?)\s*(%?)/.exec(written ?? '') ?? [];
  return number === undefined ? undefined : number + (percent || 'px');
}

/** Whether an attribute gives the image a size; `width="auto"` does not */
export const isSizeAttribute = (written: string | undefined): boolean => attributeSize(written) !== undefined;

const LAPTOP_HEIGHT = 900;
const PX: Record<string, number> = { px: 1, em: 16, rem: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, pt: 96 / 72, pc: 16 };

function pixelsOf(value: Value, screen: number): number | null {
  const [, number, unit] = /^([\d.]+)([a-z]+)$/.exec(value ?? '') ?? [];
  if (!number || !unit) return value === '0' ? 0 : null;
  if (/v[wh]$/.test(unit)) return (Number(number) * (unit.endsWith('w') ? screen : LAPTOP_HEIGHT)) / 100;
  return PX[unit] === undefined ? null : Number(number) * PX[unit]!;
}

const MAX_PARENTS = 8;
/** Elements between an image and the box that holds its place: a wrapper, a link, a `<picture>` */
const BOX_DEPTH = 3;
/** Elements that fill the width they are given where no CSS says otherwise */
const BLOCKS: ReadonlySet<string> = new Set(['div', 'figure', 'section', 'article', 'li', 'p', 'header', 'footer', 'main', 'aside']);

const shown = new WeakMap<Element, readonly boolean[]>();
const EVERYWHERE = SCREENS.map(() => true);

/**
 * On which of {@link SCREENS} an element is on the page at all. Hidden is what
 * a screen's width hides, as `hidden xl:grid` or `lg:hidden` do. What is hidden
 * on every screen is a tab or a menu a script opens, and counts as shown.
 */
function shownOn($: CheerioAPI, el: Element): readonly boolean[] {
  const known = shown.get(el);
  if (known) return known;
  const around = el.parent && isTag(el.parent) ? shownOn($, el.parent) : EVERYWHERE;
  const declarations = appliedTo($, el);
  let own: readonly boolean[] = EVERYWHERE;
  if (declarations.some(({ property, value }) => property === 'display' && value === 'none')) {
    own = SCREENS.map((width) => !valuesAt(declarations, 'display', width, true).every((value) => value === 'none'));
    if (!own.includes(true)) own = EVERYWHERE;
  }
  const result = own === EVERYWHERE ? around : own === around ? own : own.map((is, i) => is && around[i]!);
  shown.set(el, result);
  return result;
}

/** Which of the screens draw an element, as a mask with a 1 for each, or null where all of them do or none does */
export function someScreensOf($: CheerioAPI, el: Element): string | null {
  const screens = shownOn($, el);
  return screens.includes(true) && screens.includes(false) ? screens.map(Number).join('') : null;
}

/** Whether no screen is in both masks: one block written once for narrow screens and once for wide ones */
export const neverTogether = (a: string, b: string): boolean => ![...a].some((is, i) => is === '1' && b[i] === '1');

/** Whether an element itself is drawn on a screen when the page loads: a closed menu is not; `maybe` where it depends, as `hidden dark:block` does */
export function isDrawn($: CheerioAPI, el: Element, view: View): boolean | 'maybe' {
  const [plain, ...others] = valuesAt(appliedTo($, el), 'display', VIEWS[view], true);
  return plain !== 'none' || (others.some((value) => value !== 'none') && 'maybe');
}

/**
 * The box of the padding trick, named for what it does: `pub__aspect-ratio-box`,
 * `aspect-ratio-container`, `ratio-box--16-9`. `keep-aspect-ratio` on an image
 * says that it scales, not that its place is held, and ends in none of these.
 */
const RATIO_BOX = /(?:^|[-_])(?:aspect-?ratio|ratio)[-_]?(?:box|container|wrapper|holder|placeholder)(?:$|[-_])/i;
/** Elements between the box and its image: a wrapper, a `<picture>` */
const RATIO_BOX_DEPTH = 3;

function inRatioBox(el: Element, isBox: (at: Element) => boolean = (at) => classesOf(at).some((name) => RATIO_BOX.test(name))): boolean {
  let at = el.parent;
  for (let depth = 0; depth < RATIO_BOX_DEPTH && at && isTag(at); depth++, at = at.parent) {
    if (isBox(at)) return true;
  }
  return false;
}

/** The padding that makes the box, in its own style: `padding-bottom: 66.67%`; under a tenth of the width it is space around something */
const RATIO_PADDING = /(?:^|;)\s*padding-(?:bottom|top)\s*:\s*(\d+(?:\.\d+)?)%/i;

/** A box with nothing in it but the image, as high as a share of its width: the place is there before the file */
const isPaddedBox = ($: CheerioAPI) => (at: Element): boolean =>
  Number(RATIO_PADDING.exec(at.attribs['style'] ?? '')?.[1]) >= 10 && $(at).find('img').length === 1 && $(at).text().trim() === '';

/** Whether an element is what a `<video>`, an `<audio>` or an `<object>` holds for a browser that cannot play it: no other draws it */
export const isFallback = ($: CheerioAPI, el: Element): boolean => $(el).closest('video, audio, object').length > 0;

export type Held = 'css' | 'class' | 'never shown' | null;

export interface Place {
  held: Held;
  /** Which sides are not known on some screen, where nothing holds it */
  missing: Sides;
}

/**
 * What holds the image's place on every screen that shows it: `css` for its
 * attributes, its `style`, the page's own `<style>` and a parent's padding in
 * percent; `class` when class
 * names of a framework, or a box named for its aspect ratio, have to say so; null when nothing the page shows does.
 * `never shown` when no screen draws it, which moves nothing either: so is
 * what a `<video>`, an `<audio>` or an `<object>` holds for a browser that
 * cannot play it.
 */
export function placeOf($: CheerioAPI, el: Element, style: string | undefined, attribute: Attribute = (name) => el.attribs[name]): Place {
  if (isFallback($, el)) return { held: 'never shown', missing: NONE };
  // The style of a lazy image's <noscript> copy counts as its own
  if (style !== undefined && style !== el.attribs['style']) {
    applied.delete(el);
    appliedTo($, el, style);
  }
  const screens = shownOn($, el);
  const widths = SCREENS.filter((_, i) => screens[i]);
  if (widths.length === 0) return { held: 'never shown', missing: NONE };
  const missing = (named: boolean): Sides => {
    const each = widths.map((width) => new At($, width, named).unknown(el, attribute));
    return { width: each.some(({ width }) => width), height: each.some(({ height }) => height) };
  };
  const sides = missing(true);
  if ((sides.width || sides.height) && inRatioBox(el, isPaddedBox($))) return { held: 'css', missing: NONE };
  if ((sides.width || sides.height) && inRatioBox(el)) return { held: 'class', missing: NONE };
  if (sides.width || sides.height) return { held: null, missing: sides };
  const byCss = missing(false);
  return { held: byCss.width || byCss.height ? 'class' : 'css', missing: NONE };
}

/** On whose class names `class` rests: "Tailwind CSS", or the site's own where it uses no framework */
export const classNamesOf = ($: CheerioAPI): string => frameworkNames(frameworksOf($)) || 'the site';

/**
 * An image's size attributes as it is drawn on a screen. Shopify and others
 * write the file's own pixels there (`width="2000"`) beside the slot it is
 * shown in (`sizes="267px"`): a narrower slot is the width, in proportion.
 */
function drawnAttribute(el: Element, view: View, attribute: Attribute): Attribute {
  const width = parseFloat(attributeSize(attribute('width')) ?? '');
  const slot = attribute('width')?.includes('%') ? null : statedSlot(el, { width: VIEWS[view], height: LAPTOP_HEIGHT });
  if (slot === null || !(slot < width)) return attribute;
  return (name) => {
    const written = attribute(name);
    return attributeSize(written)?.endsWith('px') ? String((parseFloat(written!) * slot) / width) : written;
  };
}

/** About the size an image is drawn at on a screen, in CSS pixels; null for a side what is read does not say */
export function drawnSize($: CheerioAPI, el: Element, view: View, attribute: Attribute = (name) => el.attribs[name]): { width: number | null; height: number | null } {
  const at = new At($, VIEWS[view], true);
  const drawn = drawnAttribute(el, view, attribute);
  return { width: at.size(el, 'width', drawn), height: at.size(el, 'height', drawn) };
}
