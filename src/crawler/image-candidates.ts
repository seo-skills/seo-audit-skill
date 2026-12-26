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

/** A large phone, a laptop with a standard and a high-density display, and a desktop monitor */
const SCREENS: Screen[] = [
  { width: 430, height: 932, pixelRatio: 3 },
  { width: 1440, height: 900, pixelRatio: 1 },
  { width: 1440, height: 900, pixelRatio: 2 },
  { width: 1920, height: 1080, pixelRatio: 1 },
];

/** Formats every current browser draws; a `<source>` of another type is passed over */
const DRAWN = /^image\/(?:avif|webp|jpe?g|png|apng|gif|svg\+xml)\s*(?:;|$)/i;

function pixels(length: string, screen: Screen): number | null {
  const match = /^\+?(\d+(?:\.\d+)?|\.\d+)(px|r?em|vw|vh)$/i.exec(length);
  if (!match) return null;
  const unit = match[2].toLowerCase();
  return Number(match[1]) * (unit === 'px' ? 1 : unit === 'vw' ? screen.width / 100 : unit === 'vh' ? screen.height / 100 : 16);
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
 * How wide `sizes` says the image is, in CSS pixels. What cannot be worked
 * out from the attribute (`auto`, `calc()`) counts as the full screen, which
 * is also what no `sizes` means.
 */
function slotWidth(sizes: string | undefined, screen: Screen): number {
  for (const entry of splitOutside(sizes ?? '', /,/)) {
    const words = splitOutside(entry, /\s/);
    const length = words.pop();
    if (!length || /^auto$/i.test(length) || (words.length > 0 && !matches(words.join(' '), screen))) continue;
    return pixels(length, screen) ?? screen.width;
  }
  return screen.width;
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
  media: string | undefined;
}

/** The files a tag's `srcset` lists, or null when it lists none; `src` is its 1x file when it has no other */
function offerOf({ attribs }: Element, names: readonly string[], src?: string): Offer | null {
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
    return { candidates, widths, sizes: attribs['sizes'] ?? attribs['data-sizes'], media: attribs['media'] };
  }
  return null;
}

/** The smallest file that is sharp on a screen, else the largest */
function choose({ candidates, widths, sizes }: Offer, screen: Screen): Candidate {
  const needed = widths ? slotWidth(sizes, screen) * screen.pixelRatio : screen.pixelRatio;
  return candidates.find(({ value }) => value >= needed) ?? candidates[candidates.length - 1]!;
}

/**
 * The largest file common screens load instead of the image's address, or
 * null when one of them loads that address: it has no `srcset`, or is what
 * the `srcset` gives.
 */
export function loadedInstead({ url, lazy, tag }: ImageSource, baseUrl: string): string | null {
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
    const offer = type && !DRAWN.test(type) ? null : offerOf(child, names);
    if (offer) offers.push(offer);
  }
  const listed = offerOf(tag, names, url);
  // `media` on an <img> means nothing
  if (listed) offers.push({ ...listed, media: undefined });

  let largest: Candidate | null = null;
  const files = new Set<string>();
  for (const screen of SCREENS) {
    const offer = offers.find(({ media }) => !media || matches(media, screen));
    const file = offer && choose(offer, screen);
    if (!file || file.url === url) return null;
    files.add(file.url);
    if (!largest || file.value > largest.value) largest = file;
  }
  const own = absolute(url);
  return largest && ![...files].some((file) => absolute(file) === own) ? absolute(largest.url) : null;
}
