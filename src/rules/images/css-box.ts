/**
 * Whether CSS the page itself shows holds an image's place while it loads.
 *
 * Read: the image's `style`, the page's `<style>` blocks, and the class names
 * Tailwind and the frameworks like it use for a size or a position, which say
 * what an external stylesheet does without a request for it. Nothing else of
 * an external stylesheet is known, so an image only it sizes counts as unsized.
 */
import type { CheerioAPI } from 'cheerio';
import { isTag, type Element } from 'domhandler';

type Property = 'width' | 'height' | 'aspect-ratio' | 'position';

interface Declaration {
  property: Property;
  value: string;
  important: boolean;
}

interface SizeRule {
  selector: string;
  /** Holds on some screens only: inside `@media`, `@supports` or `@container` */
  conditional: boolean;
  declarations: Declaration[];
  specificity: number;
  order: number;
}

/** A page's rules that set a size or a position, by what the selector's last part asks of the element */
type SizeRules = Map<string, SizeRule[]>;

const SIZING = /(?:^|[;{\s])(?:width|height|aspect-ratio|position)\s*:/i;
const DECLARATION = /(?:^|;)\s*(width|height|aspect-ratio|position)\s*:\s*([^;]+)/gi;

function declarationsOf(text: string): Declaration[] {
  return [...text.matchAll(DECLARATION)].map(([, property, value]) => ({
    property: property!.toLowerCase() as Property,
    value: value!.replace(/!\s*important\s*$/i, '').trim().toLowerCase(),
    important: /!\s*important\s*$/i.test(value!),
  }));
}

/** At-rules around rules that apply on every screen */
const UNCONDITIONAL = /^@(?:layer\b|media\s+(?:all|screen)\s*$)/i;
const CONDITIONAL = /^@(?:media|supports|container)\b(?!\s+print\b)/i;

/** Every style rule of `css` that sets a size, in source order */
function readRules(css: string, conditional: boolean, add: (selector: string, declarations: Declaration[], conditional: boolean) => void): void {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  // What each open brace belongs to: a rule's selector, a group of rules, or something to pass over
  const open: Array<{ selector: string | null; skipped: boolean; conditional: boolean }> = [];
  const mark = /[{};]|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g;
  let from = 0;
  let own = '';
  const flush = () => {
    const at = open[open.length - 1];
    if (at?.selector && !at.skipped && SIZING.test(own)) add(at.selector, declarationsOf(own), at.conditional);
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
      const inherited = { selector: at?.selector ?? null, skipped: at?.skipped ?? false, conditional: at?.conditional ?? conditional };
      if (!prelude.startsWith('@')) {
        // A rule nested in another one is left out: its selector needs its parent's
        open.push({ ...inherited, selector: prelude, skipped: inherited.skipped || inherited.selector !== null });
      } else if (UNCONDITIONAL.test(prelude)) open.push(inherited);
      else if (CONDITIONAL.test(prelude)) open.push({ ...inherited, conditional: true });
      else open.push({ ...inherited, skipped: true });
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
  $('style').each((_, el) => {
    const media = (el.attribs['media'] ?? '').trim().toLowerCase();
    if (media.startsWith('print') || $(el).closest('noscript, template').length > 0) return;
    readRules($(el).text(), media !== '' && media !== 'all' && media !== 'screen', (prelude, declarations, conditional) => {
      order++;
      for (const written of selectorsOf(prelude)) {
        const selector = written.trim();
        const key = selector && selector.length <= MAX_SELECTOR && keyOf(selector);
        if (!key) continue;
        const rule = { selector, conditional, declarations, specificity: specificityOf(selector), order };
        const known = rules.get(key);
        if (known) known.push(rule);
        else rules.set(key, [rule]);
      }
    });
  });
  return rules;
}

const known = new WeakMap<CheerioAPI, SizeRules>();
function rulesOf($: CheerioAPI): SizeRules {
  let rules = known.get($);
  if (!rules) known.set($, (rules = sizeRules($)));
  return rules;
}

const classesOf = (el: Element): string[] => (el.attribs['class'] ?? '').split(/\s+/).filter(Boolean);

interface Box {
  /** What applies on every screen */
  value: Partial<Record<Property, string>>;
  /** What some screens get in its place */
  other: Partial<Record<Property, string[]>>;
}

/** What the page's `<style>` blocks and the element's own `style` set on it */
function boxOf($: CheerioAPI, el: Element, style: string | undefined): Box {
  const rules = rulesOf($);
  const applied: Array<Declaration & { rank: number[]; conditional: boolean }> = [];
  const keys = rules.size === 0 ? [] : [el.name, '*', ...classesOf(el).map((name) => `.${name}`), ...(el.attribs['id'] ? [`#${el.attribs['id']}`] : [])];
  for (const key of new Set(keys)) {
    for (const { selector, conditional, declarations, specificity, order } of rules.get(key) ?? []) {
      if (selector !== key) {
        try {
          if (!$(el).is(selector)) continue;
        } catch {
          // A selector this parser does not know
          continue;
        }
      }
      for (const declaration of declarations) applied.push({ ...declaration, conditional, rank: [declaration.important ? 1 : 0, 0, specificity, order] });
    }
  }
  for (const declaration of declarationsOf(style ?? '')) applied.push({ ...declaration, conditional: false, rank: [declaration.important ? 1 : 0, 1, 0, 0] });
  const above = (a: number[], b: number[]): number => a.map((value, i) => value - b[i]!).find((difference) => difference !== 0) ?? 0;
  applied.sort((a, b) => above(a.rank, b.rank));
  const box: Box = { value: {}, other: {} };
  for (const { property, value, conditional } of applied) {
    if (conditional) (box.other[property] ??= []).push(value);
    else {
      box.value[property] = value;
      delete box.other[property];
    }
  }
  return box;
}

const UNITS = '(?:px|r?em|[sld]?v[wh]|vmin|vmax|ch|ex|cm|mm|in|pt|pc)';
const FIXED = new RegExp(`^(?:0|[\\d.]+${UNITS}|(?:calc|min|max|clamp)\\((?:(?!%|var\\(|auto|content)[^;])+\\))$`);
/** A length no parent has a say in */
const isFixed = (value: string): boolean => FIXED.test(value);
/** A length known before the image is: of the parent's width, which no image decides */
const isWidth = (value: string): boolean => isFixed(value) || /^[\d.]+%$/.test(value) || /^(?:calc|min|max|clamp)\((?:(?!var\(|auto|content)[^;])*\)$/.test(value);
const isRatio = (value: string): boolean => /\d/.test(value);
const isPlaced = (value: string): boolean => value === 'absolute' || value === 'fixed';

const everywhere = ({ value, other }: Box, property: Property, test: (value: string) => boolean): boolean =>
  value[property] !== undefined && test(value[property]) && (other[property] ?? []).every(test);

/** A size in a class name: `w-6`, `h-[24px]`, `size-1.5`, `w-1/2`; what a prefix (`md:`) sets apart is judged by {@link undone} */
const NUMBER = `(?:px|\\d+(?:\\.\\d+)?|\\[[\\d.]+${UNITS}\\])`;
const WIDE = new RegExp(`^(?:w|size)-(?:${NUMBER}|full|screen|\\d+/\\d+|\\[[\\d.]+%\\])$`);
const TALL = new RegExp(`^(?:h|size)-(?:${NUMBER}|screen|[sld]vh)$`);
const RATIO = /^aspect-(?:square|video|\d+\/\d+|\[[\d./]+\])$/;
const FILLS_HEIGHT = /^(?:h|size)-full$/;
const PLACED = /^(?:absolute|fixed)$/;
/** A second name of the same family: `absolute` alone may be anyone's class */
const PLACES = /^-?(?:inset|top|right|bottom|left)-|^(?:w|h|size|z)-/;

/** Whether a prefixed class takes back, on some screens, what the plain one says */
const undone = (names: string[], pattern: RegExp): boolean => names.some((name) => name.includes(':') && pattern.test(name.slice(name.lastIndexOf(':') + 1)));

/** Whether class names can mean what a CSS framework makes of them: something outside the HTML styles the page */
function hasUnreadStyles($: CheerioAPI): boolean {
  return $('link[rel~="stylesheet" i][href], script[src*="tailwind" i]').length > 0;
}

const MAX_PARENTS = 5;

/** Whether something around the element gives `height: 100%` a height to be a share of; `byClass` when only names say so */
function parentHeight($: CheerioAPI, el: Element, names: boolean): 'css' | 'class' | null {
  let byClass = false;
  let at = el.parent;
  for (let depth = 0; depth < MAX_PARENTS && at && isTag(at); depth++, at = at.parent) {
    const box = boxOf($, at, at.attribs['style']);
    if (everywhere(box, 'height', isFixed) || everywhere(box, 'aspect-ratio', isRatio)) return byClass ? 'class' : 'css';
    const own = names ? classesOf(at) : [];
    const sized = (own.some((name) => TALL.test(name)) && !undone(own, /^(?:h|size)-(?:auto|fit|max|min|full)$/)) || own.some((name) => RATIO.test(name));
    const inset = own.some((name) => PLACED.test(name)) && own.some((name) => /^inset-(?:y-)?\d/.test(name)) && !undone(own, /^(?:static|relative|sticky)$/);
    if (sized || inset) return 'class';
    if (own.some((name) => FILLS_HEIGHT.test(name))) byClass = true;
    else if (!/^100%$/.test(box.value.height ?? '')) return null;
  }
  return null;
}

export type Held = 'css' | 'class' | null;

/**
 * What holds the image's place: `css` for the page's own `<style>` or `style`,
 * `class` when only class names say so, null when nothing the page shows does.
 */
export function heldBy($: CheerioAPI, el: Element, style: string | undefined): Held {
  const box = boxOf($, el, style);
  // An attribute is a size the style may still replace
  const attribute = (name: 'width' | 'height') => box.value[name] === undefined && !box.other[name] && /^\s*\d/.test(el.attribs[name] ?? '');
  if (everywhere(box, 'position', isPlaced)) return 'css';
  const wide = attribute('width') || everywhere(box, 'width', isWidth);
  const tall = attribute('height') || everywhere(box, 'height', isFixed);
  if (wide && tall) return 'css';
  if ((wide || tall) && everywhere(box, 'aspect-ratio', isRatio)) return 'css';

  const names = hasUnreadStyles($);
  const own = names ? classesOf(el) : [];
  if (own.some((name) => PLACED.test(name)) && own.some((name) => PLACES.test(name)) && !undone(own, /^(?:static|relative|sticky)$/)) return 'class';
  const wideName = own.some((name) => WIDE.test(name)) && !undone(own, /^(?:w|size)-(?:auto|fit|max|min)$/);
  const tallName = own.some((name) => TALL.test(name)) && !undone(own, /^(?:h|size)-(?:auto|fit|max|min|full)$/);
  if ((wide || wideName) && (tall || tallName)) return 'class';
  if ((wide || wideName || tall || tallName) && own.some((name) => RATIO.test(name))) return 'class';

  // Fills a parent: held when the parent's height is known without the image
  const fillsByCss = everywhere(box, 'height', (value) => value === '100%');
  const fillsByName = own.some((name) => FILLS_HEIGHT.test(name)) && !undone(own, /^(?:h|size)-(?:auto|fit|max|min)$/);
  if ((wide || wideName) && (fillsByCss || fillsByName)) {
    const parent = parentHeight($, el, names);
    return parent && (parent === 'class' || !wide || !fillsByCss) ? 'class' : parent;
  }
  return null;
}
