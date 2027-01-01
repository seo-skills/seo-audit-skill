/**
 * What the class names of Tailwind CSS and Bootstrap set on an element.
 *
 * Their stylesheet is a file no rule fetches, but their names say what it
 * holds. The same name differs between the two (`h-100` is 100% in Bootstrap
 * and 25rem in Tailwind 4), and on another site it can be anyone's own class,
 * so names count only where the page shows which framework wrote them.
 *
 * Tailwind (UnoCSS and Windi write the same names) is recognised by its
 * stylesheet's or script's address, or by one name only it has: a prefix with
 * a colon (`md:h-auto`), a value in brackets (`h-[70px]`), `size-4`,
 * `inset-0`, `w-full`, `aspect-video`, `object-cover`, `h-3.5`; or by two
 * numbered sizes no other framework has (`w-6 h-6`). Bootstrap by its
 * address, or by `d-flex`, `col-md-6`, `img-fluid`, `position-absolute`,
 * `justify-content-*`, `btn-primary` or `container-fluid`.
 */
import type { CheerioAPI } from 'cheerio';

export type Property =
  | 'width'
  | 'height'
  | 'aspect-ratio'
  | 'position'
  | 'display'
  | 'inset'
  | 'top'
  | 'bottom'
  | 'overflow'
  | 'flex-direction'
  | 'flex-flow'
  | 'flex-wrap'
  | 'align-items'
  | 'align-self'
  | 'min-height';

/** The screens a declaration applies on: widths in CSS pixels; `maybe` when something but the width decides too */
export interface When {
  min: number;
  max: number;
  maybe: boolean;
}

export const ALWAYS: When = { min: 0, max: Infinity, maybe: false };

export const both = (a: When, b: When): When => ({ min: Math.max(a.min, b.min), max: Math.min(a.max, b.max), maybe: a.maybe || b.maybe });

export interface ClassDeclaration {
  property: Property;
  value: string;
  important: boolean;
  when: When;
  /** Place in the framework's stylesheet: of two that apply, the later one wins */
  order: number;
}

export interface Frameworks {
  tailwind: boolean;
  bootstrap: boolean;
}

const TAILWIND_ADDRESS = 'link[rel~="stylesheet" i][href*="tailwind" i], script[src*="tailwind" i]';
const BOOTSTRAP_ADDRESS = 'link[rel~="stylesheet" i][href*="bootstrap" i]';
const TAILWIND_NAME =
  /^(?:(?:max-|min-)?(?:sm|md|lg|xl|2xl)|dark|hover|focus|group-hover|focus-visible|motion-safe|motion-reduce):!?-?[a-z[]|^!?-?[a-z][a-z-]*-\[[^\]]+\]!?$|^(?:size|inset|inset-x|inset-y)-(?:\d|px$|full$)|^[wh]-(?:full|screen|px|\d+\.5|[sld]vh)$|^aspect-(?:square|video)$|^object-(?:cover|contain|fill|scale-down)$|^rounded-(?:md|lg|xl|[234]xl|full)$/;
/** Numbers of Tailwind's own scale; Bootstrap has 25, 50, 75 and 100 */
const TAILWIND_SIZE = /^[wh]-(?!25$|50$|75$)\d{1,2}$/;
const BOOTSTRAP_NAME =
  /^(?:d(?:-(?:sm|md|lg|xl|xxl))?-(?:none|flex|block|inline|inline-block|inline-flex|grid)|col-(?:sm|md|lg|xl|xxl)-\d+|img-fluid|container-fluid|position-(?:absolute|relative|fixed|sticky|static)|justify-content-[a-z-]+|btn-(?:outline-)?(?:primary|secondary)|embed-responsive|ratio-\d+x\d+)$/;

const found = new WeakMap<CheerioAPI, Frameworks>();

/** Which of the two wrote the page's class names */
export function frameworksOf($: CheerioAPI): Frameworks {
  const known = found.get($);
  if (known) return known;
  const frameworks = { tailwind: false, bootstrap: false };
  found.set($, frameworks);
  // Without a file that styles the page the names say nothing; what its own <style> blocks say is read there
  if ($('link[rel~="stylesheet" i][href], script[src*="tailwind" i]').length === 0) return frameworks;
  frameworks.tailwind = $(TAILWIND_ADDRESS).length > 0;
  frameworks.bootstrap = $(BOOTSTRAP_ADDRESS).length > 0;
  const seen = new Set<string>();
  const sizes = new Set<string>();
  for (const el of $('[class]').toArray()) {
    if (frameworks.tailwind && frameworks.bootstrap) break;
    for (const name of (el.attribs['class'] ?? '').split(/\s+/)) {
      if (!name || seen.has(name)) continue;
      seen.add(name);
      if (TAILWIND_NAME.test(name)) frameworks.tailwind = true;
      else if (BOOTSTRAP_NAME.test(name)) frameworks.bootstrap = true;
      else if (TAILWIND_SIZE.test(name) && sizes.add(name).size > 1) frameworks.tailwind = true;
    }
  }
  return frameworks;
}

/** The frameworks' names, to say on whose word an image counts as held */
export const frameworkNames = ({ tailwind, bootstrap }: Frameworks): string =>
  [tailwind ? 'Tailwind CSS' : '', bootstrap ? 'Bootstrap' : ''].filter(Boolean).join(' and ');

const TAILWIND_SCREENS: Record<string, number> = { sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 };
const BOOTSTRAP_SCREENS: Record<string, number> = { sm: 576, md: 768, lg: 992, xl: 1200, xxl: 1400 };
/** Just under a breakpoint: `max-md:` ends where `md:` starts */
const UNDER = 0.02;

/** States and generated boxes: nothing about the element at rest */
const NOT_AT_REST = /^(?:hover|focus|focus-within|focus-visible|active|visited|target|disabled|checked|before|after|print|placeholder|marker|selection|file|first-line|first-letter|backdrop|group|peer|\*|\*\*|\[)/;

const inPixels = (length: string): number | null => {
  const match = /^([\d.]+)(px|r?em)$/.exec(length);
  return match ? Number(match[1]) * (match[2] === 'px' ? 1 : 16) : null;
};

/** When a prefix applies, or null for a state the element is not in when the page loads */
function whenOf(prefix: string): When | null {
  if (NOT_AT_REST.test(prefix)) return null;
  const own = TAILWIND_SCREENS[prefix];
  if (own !== undefined) return { ...ALWAYS, min: own };
  const [, side, value] = /^(min|max)-(.+)$/.exec(prefix) ?? [];
  const limit = value === undefined ? null : (TAILWIND_SCREENS[value] ?? inPixels(value.replace(/^\[|\]$/g, '')));
  if (limit !== null) return side === 'min' ? { ...ALWAYS, min: limit } : { ...ALWAYS, max: limit - UNDER };
  // `dark:`, `@md:`, `data-[open]:`, a screen the site named itself
  return { ...ALWAYS, maybe: true };
}

/** `a:b-[c:d]:e` cut at the colons outside brackets */
function partsOf(name: string): string[] {
  if (!name.includes('[')) return name.split(':');
  const parts = [''];
  let depth = 0;
  for (const char of name) {
    if (char === '[' || char === '(') depth++;
    else if (char === ']' || char === ')') depth--;
    if (char === ':' && depth === 0) parts.push('');
    else parts[parts.length - 1] += char;
  }
  return parts;
}

const KEYWORDS: Record<string, string> = { auto: 'auto', full: '100%', px: '1px', fit: 'fit-content', max: 'max-content', min: 'min-content' };

/** The CSS value after `w-`, `h-`, `size-` or `inset-`, or null when it is no size */
function sizeOf(value: string, screen: 'vw' | 'vh', percents: boolean): string | null {
  if (KEYWORDS[value]) return KEYWORDS[value];
  if (value === 'screen') return `100${screen}`;
  if (/^[sld]v[wh]$/.test(value)) return `100${value}`;
  if (percents && /^(?:25|50|75|100)$/.test(value)) return `${value}%`;
  if (/^\d+(?:\.\d+)?$/.test(value)) return `${Number(value) * 4}px`;
  const share = /^(\d+)\/(\d+)$/.exec(value);
  if (share && Number(share[2]) > 0) return `${(Number(share[1]) / Number(share[2])) * 100}%`;
  const own = /^\[(.+)\]$/.exec(value)?.[1];
  return own ? own.replace(/_/g, ' ').toLowerCase() : null;
}

const DISPLAYS = new Set(['block', 'inline-block', 'inline', 'flex', 'inline-flex', 'grid', 'inline-grid', 'table', 'contents', 'flow-root', 'list-item']);
const POSITIONS = new Set(['static', 'relative', 'absolute', 'fixed', 'sticky']);
const ALIGNS: Record<string, string> = { start: 'flex-start', end: 'flex-end', center: 'center', baseline: 'baseline', stretch: 'stretch', auto: 'auto' };

type Setting = [property: Property, value: string];

function tailwindUtility(name: string, percents: boolean): Setting[] {
  if (name === 'hidden') return [['display', 'none']];
  if (DISPLAYS.has(name)) return [['display', name]];
  if (POSITIONS.has(name)) return [['position', name]];
  if (name === 'flex-row' || name === 'flex-row-reverse' || name === 'flex-col' || name === 'flex-col-reverse') return [['flex-direction', name.slice(5).replace('col', 'column')]];
  if (name === 'flex-wrap' || name === 'flex-nowrap' || name === 'flex-wrap-reverse') return [['flex-wrap', name.slice(5)]];
  const [, kind, value] = /^(w|h|size|min-h|aspect|inset|inset-y|top|bottom|items|self)-(.+)$/.exec(name) ?? [];
  if (!kind || !value) return [];
  if (kind === 'items' || kind === 'self') return ALIGNS[value] ? [[kind === 'items' ? 'align-items' : 'align-self', ALIGNS[value]]] : [];
  if (kind === 'aspect') {
    const ratio = value === 'square' ? '1 / 1' : value === 'video' ? '16 / 9' : value.replace(/^\[|\]$/g, '').replace(/_/g, ' ');
    return /^[\d./ ]+$|^auto$/.test(ratio) ? [['aspect-ratio', ratio]] : [];
  }
  const width = kind === 'w' || kind === 'size' ? sizeOf(value, 'vw', percents && kind === 'w') : null;
  const height = kind === 'w' ? null : sizeOf(value, 'vh', percents && kind === 'h');
  if (kind === 'size') return width && height ? [['width', width], ['height', height]] : [];
  if (kind === 'w') return width ? [['width', width]] : [];
  if (!height) return [];
  if (kind === 'h') return [['height', height]];
  if (kind === 'min-h') return [['min-height', height]];
  if (kind === 'inset-y') return [['top', height], ['bottom', height]];
  return [[kind as Property, height]];
}

function bootstrapUtility(name: string): { set: Setting[]; min: number } | null {
  const display = /^d(?:-(sm|md|lg|xl|xxl))?-(none|flex|block|inline|inline-block|inline-flex|grid|table)$/.exec(name);
  if (display) return { set: [['display', display[2]!]], min: display[1] ? BOOTSTRAP_SCREENS[display[1]]! : 0 };
  const size = /^([wh])-(25|50|75|100|auto)$/.exec(name);
  if (size) return { set: [[size[1] === 'w' ? 'width' : 'height', size[2] === 'auto' ? 'auto' : `${size[2]}%`]], min: 0 };
  if (name === 'vw-100') return { set: [['width', '100vw']], min: 0 };
  if (name === 'vh-100') return { set: [['height', '100vh']], min: 0 };
  const position = /^position-(static|relative|absolute|fixed|sticky)$/.exec(name);
  if (position) return { set: [['position', position[1]!]], min: 0 };
  // A box of a set shape, whose one child is laid over it
  const ratio = /^(?:ratio|embed-responsive)-(\d+)(?:x|by)(\d+)$/.exec(name);
  if (ratio) return { set: [['aspect-ratio', `${ratio[1]} / ${ratio[2]}`]], min: 0 };
  return name === 'img-fluid' ? { set: [['height', 'auto']], min: 0 } : null;
}

/** What an element's class names set, in no particular order */
export function classDeclarations(names: readonly string[], { tailwind, bootstrap }: Frameworks): ClassDeclaration[] {
  const declarations: ClassDeclaration[] = [];
  if (!tailwind && !bootstrap) return declarations;
  for (const written of names) {
    if (bootstrap) {
      const own = bootstrapUtility(written);
      if (own) {
        const important = written !== 'img-fluid' && !/^(?:ratio|embed)/.test(written);
        for (const [property, value] of own.set) declarations.push({ property, value, important, when: { ...ALWAYS, min: own.min }, order: own.min });
        continue;
      }
    }
    if (!tailwind) continue;
    const parts = partsOf(written);
    const last = parts.pop()!;
    const name = last.replace(/^!|!$/g, '');
    const set = tailwindUtility(name, bootstrap);
    if (set.length === 0) continue;
    let when: When | null = ALWAYS;
    for (const prefix of parts) {
      const own = whenOf(prefix);
      when = own && when && both(when, own);
    }
    if (!when) continue;
    // `h-4` comes after `size-4`, `top-0` after `inset-0`, and a prefixed name after a plain one
    const order = (parts.length > 0 ? 10 + when.min : 0) + (/^(?:size|inset)-/.test(name) ? 0 : 1);
    for (const [property, value] of set) declarations.push({ property, value, important: last !== name, when, order });
  }
  return declarations;
}
