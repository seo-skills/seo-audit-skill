/**
 * Which file of an `<img>` browsers load.
 *
 * With a `srcset` of widths, or a `<picture>` around it, `src` is only what a
 * browser that reads neither loads. Next.js puts its largest file there
 * (3840 px) for an image shown 200 px wide, so the weight of `src` can be one
 * no visitor downloads.
 */
import { isTag, type Element } from 'domhandler';
import { LAZY_SRCSET, srcsetCandidates, type ImageSource } from './image-source.js';

interface Screen {
  /** CSS pixels */
  width: number;
  height: number;
  pixelRatio: number;
}

/**
 * A large phone, a tablet, a laptop with a scaled, a standard and a
 * high-density display, and a desktop monitor. Only the widest file they load
 * is asked for, so one more screen here costs no request.
 */
const SCREENS: Screen[] = [
  { width: 430, height: 932, pixelRatio: 3 },
  { width: 820, height: 1180, pixelRatio: 2 },
  { width: 1536, height: 864, pixelRatio: 1.25 },
  { width: 1440, height: 900, pixelRatio: 1 },
  { width: 1440, height: 900, pixelRatio: 2 },
  { width: 1920, height: 1080, pixelRatio: 1 },
];

/** Formats every current browser draws; a `<source>` of another type is passed over */
const DRAWN = /^image\/(?:avif|webp|jpe?g|png|apng|gif|svg\+xml)\s*(?:;|$)/i;

const LENGTH = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(px|r?em|[sld]?vw|[sld]?vh|cm|mm|in|pt|pc)?$/i;
const PX: Record<string, number> = { px: 1, em: 16, rem: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, pt: 96 / 72, pc: 16 };

/** A number, and whether it has a unit: `calc()` multiplies a length by a bare number only */
interface Quantity {
  value: number;
  length: boolean;
}

function quantity(text: string, screen: Screen): Quantity | null {
  const match = LENGTH.exec(text);
  if (!match) return null;
  const unit = match[2]?.toLowerCase();
  const value = Number(match[1]);
  if (!unit) return { value, length: value === 0 };
  const scale = unit.endsWith('vw') ? screen.width / 100 : unit.endsWith('vh') ? screen.height / 100 : PX[unit]!;
  return { value: value * scale, length: true };
}

/** What a length comes to on a screen, `calc()`, `min()`, `max()` and `clamp()` worked out, or null */
function pixels(text: string, screen: Screen): number | null {
  const tokens = text.match(/(?:calc|min|max|clamp)?\(|[),*/]|[+-](?=\s)|[+-]?[\d.]+[a-z]*|\S/gi) ?? [];
  let at = 0;
  const factor = (): Quantity | null => {
    const token = tokens[at++];
    if (!token?.endsWith('(')) return token === undefined ? null : quantity(token, screen);
    const parts: Quantity[] = [];
    do {
      const part = sum();
      if (!part) return null;
      parts.push(part);
    } while (tokens[at] === ',' && at++);
    if (tokens[at++] !== ')') return null;
    const values = parts.map(({ value }) => value);
    const name = token.slice(0, -1).toLowerCase();
    const { length } = parts[0]!;
    if (name === 'min') return { value: Math.min(...values), length };
    if (name === 'max') return { value: Math.max(...values), length };
    if (name === 'clamp') return values.length === 3 ? { value: Math.max(values[0]!, Math.min(values[1]!, values[2]!)), length } : null;
    return parts.length === 1 ? parts[0]! : null;
  };
  const product = (): Quantity | null => {
    let left = factor();
    while (left && (tokens[at] === '*' || tokens[at] === '/')) {
      const divide = tokens[at++] === '/';
      const right = factor();
      if (!right || (divide && right.value === 0)) return null;
      left = { value: divide ? left.value / right.value : left.value * right.value, length: left.length || right.length };
    }
    return left;
  };
  const sum = (): Quantity | null => {
    let left = product();
    while (left && (tokens[at] === '+' || tokens[at] === '-')) {
      const sign = tokens[at++] === '-' ? -1 : 1;
      const right = product();
      if (!right) return null;
      left = { value: left.value + sign * right.value, length: left.length && right.length };
    }
    return left;
  };
  const result = sum();
  return result && result.length && at === tokens.length && result.value >= 0 ? result.value : null;
}

/** Whether a media query holds; one that asks for more than the screen's size does not */
function matches(query: string, screen: Screen): boolean {
  return query.split(',').some((part) =>
    part
      .trim()
      .split(/\s+and\s+/i)
      .every((condition) => {
        if (/^(?:only\s+)?(?:screen|all)$/i.test(condition)) return true;
        const match = /^\(\s*(min|max)-(width|height)\s*:\s*([^)]+?)\s*\)$/i.exec(condition);
        const limit = match && pixels(match[3], screen);
        if (!match || limit === null) return false;
        const own = match[2].toLowerCase() === 'width' ? screen.width : screen.height;
        return match[1].toLowerCase() === 'min' ? own >= limit : own <= limit;
      })
  );
}

/** `text` cut at each `separator` that is not inside parentheses */
function splitOutside(text: string, separator: RegExp): string[] {
  const parts = [''];
  let depth = 0;
  for (const char of text) {
    if (char === '(') depth++;
    else if (char === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && separator.test(char)) parts.push('');
    else parts[parts.length - 1] += char;
  }
  return parts.filter(Boolean);
}

/**
 * How wide `sizes` says the image is, in CSS pixels. With `auto` a browser or
 * a lazy loader measures the box: `written`, the `width` attribute, is what
 * the page says of it. What cannot be worked out counts as the full screen,
 * which is also what no `sizes` means.
 */
function slotWidth(sizes: string | undefined, written: string | undefined, screen: Screen): number {
  let auto = false;
  for (const entry of splitOutside(sizes ?? '', /,/)) {
    const words = splitOutside(entry, /\s/);
    const length = words.pop();
    if (length && /^auto$/i.test(length)) auto = true;
    else if (length && (words.length === 0 || matches(words.join(' '), screen))) return pixels(length, screen) ?? screen.width;
  }
  const width = auto ? parseInt(written ?? '', 10) : NaN;
  return width > 0 ? Math.min(width, screen.width) : screen.width;
}

/**
 * How wide a tag's own `sizes` says the image is on a screen, in CSS pixels;
 * null without one, and for `auto` or what cannot be worked out.
 */
export function statedSlot({ attribs }: Element, screen: Pick<Screen, 'width' | 'height'>): number | null {
  const at = { ...screen, pixelRatio: 1 };
  for (const entry of splitOutside(attribs['sizes'] ?? '', /,/)) {
    const words = splitOutside(entry, /\s/);
    const length = words.pop();
    if (!length || /^auto$/i.test(length)) continue;
    if (words.length === 0 || matches(words.join(' '), at)) return pixels(length, at);
  }
  return null;
}

interface Candidate {
  url: string;
  /** Image pixels, or the pixel ratio it is for */
  value: number;
}

/** What one tag offers: its candidates, smallest first, and how to choose among them */
interface Offer {
  candidates: Candidate[];
  widths: boolean;
  sizes: string | undefined;
  /** The `width` attribute of the image */
  written: string | undefined;
  media: string | undefined;
}

/** The files a tag's `srcset` lists, or null when it lists none; `src` is its 1x file when it has no other */
function offerOf({ attribs }: Element, names: readonly string[], written: string | undefined, src?: string): Offer | null {
  for (const name of names) {
    const listed = srcsetCandidates(attribs[name]).filter(({ url }) => !/^(?:data:|about:|#)/i.test(url) && !/[{}]/.test(url));
    const widths = listed.some(({ descriptor }) => /\d+w/i.test(descriptor));
    const candidates: Candidate[] = [];
    for (const { url, descriptor } of listed) {
      const value = Number(widths ? /(\d+)w/i.exec(descriptor)?.[1] : descriptor === '' ? 1 : /^([\d.]+)x$/i.exec(descriptor)?.[1]);
      if (value > 0) candidates.push({ url, value });
    }
    if (candidates.length === 0) continue;
    if (!widths && src && !candidates.some(({ value }) => value === 1)) candidates.push({ url: src, value: 1 });
    candidates.sort((a, b) => a.value - b.value);
    return { candidates, widths, written, sizes: attribs['sizes'] ?? attribs['data-sizes'] ?? attribs['data-lazy-sizes'], media: attribs['media'] };
  }
  return null;
}

/** The smallest file that is sharp on a screen, else the largest */
function choose({ candidates, widths, sizes, written }: Offer, screen: Screen): Candidate {
  const needed = widths ? slotWidth(sizes, written, screen) * screen.pixelRatio : screen.pixelRatio;
  return candidates.find(({ value }) => value >= needed) ?? candidates[candidates.length - 1]!;
}

/**
 * The files common screens load for an image, the widest first, or null when
 * its `srcset` and `<picture>` give them nothing but its own address.
 */
export function loadedFiles({ url, lazy, tag }: ImageSource, baseUrl: string): string[] | null {
  const absolute = (address: string): string => {
    try {
      return new URL(address, baseUrl).href;
    } catch {
      return address;
    }
  };
  // Read only when a loader fills them in: beside a real `src`, that file is loaded first
  const names = lazy ? [...LAZY_SRCSET, 'srcset'] : ['srcset'];
  const picture = tag.parent && isTag(tag.parent) && tag.parent.name === 'picture' ? tag.parent : null;
  const offers: Offer[] = [];
  for (const child of picture?.children ?? []) {
    if (!isTag(child) || child.name !== 'source') continue;
    const type = child.attribs['type']?.trim();
    const offer = type && !DRAWN.test(type) ? null : offerOf(child, names, tag.attribs['width']);
    if (offer) offers.push(offer);
  }
  const listed = offerOf(tag, names, tag.attribs['width'], url);
  // `media` on an <img> means nothing
  if (listed) offers.push({ ...listed, media: undefined });
  if (offers.length === 0) return null;

  // To how many image pixels wide each file is, as far as the markup says
  const files = new Map<string, number>();
  for (const screen of SCREENS) {
    const offer = offers.find(({ media }) => !media || matches(media, screen));
    const file = offer && choose(offer, screen);
    const width = !file ? 0 : offer.widths ? file.value : file.value * screen.width;
    const address = absolute(file ? file.url : url);
    files.set(address, Math.max(files.get(address) ?? 0, width));
  }
  const loaded = [...files].sort(([, a], [, b]) => b - a).map(([address]) => address);
  return loaded.length === 1 && loaded[0] === absolute(url) ? null : loaded;
}
