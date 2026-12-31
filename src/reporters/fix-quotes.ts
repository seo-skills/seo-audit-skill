/**
 * Which parts of a fix are the site's words and not ours.
 *
 * An agent acts on a fix, so what the site wrote in it has to be told apart
 * from what we say. The checks put no free text of the site (a heading, an id,
 * an element's name) in their advice: that stays in the message and the
 * details, which are marked whole. What their advice may name is an address,
 * and a language code whose form is checked. A quoted text is marked as well,
 * for advice stored by a build that still put headings in it.
 */
import { getFixSuggestion } from './fix-suggestions.js';

/**
 * An address of any scheme (`javascript:` and `data:` as well as `https:`); a
 * scheme alone, as in "a full https:// URL", is none. Our own examples count
 * too, since a site can name any address. Names of markup and of CSS that are
 * written with a colon (`og:title`, `display:none`) are ours.
 */
const ADDRESS =
  /(?<![\w:.-])(?!(?:og|twitter|fb|article|book|product|profile|video|music|xml|xmlns|xlink|display|visibility|font-display|content-visibility|overflow|position|site|user|max-age):)[a-z][a-z0-9+.-]*:(?:\/\/)?[^\s"“”<>/][^\s"“”<>]*/gi;
/** Where a quoted text begins. The value of an attribute (`alt=""`) is ours */
const QUOTE = /="[^"]*"|(["“‘`])/g;
const CLOSING = ['"', '”', '’', '`'];

/** The parts of a fix that are the site's words, in order and apart from each other */
export function siteParts(ruleId: string, fix: string): Array<{ start: number; end: number }> {
  if (fix === getFixSuggestion(ruleId)) return [];
  const parts = [...fix.matchAll(ADDRESS)].map(({ 0: address, index }) => ({ start: index, end: index + address.replace(/[.,;:)]+$/, '').length }));
  const open = [...fix.matchAll(QUOTE)].find((match) => match[1])?.index;
  if (open !== undefined) {
    // A heading can hold quotation marks too, so the text goes on to the last of them, or to the end
    const close = Math.max(...CLOSING.map((mark) => fix.lastIndexOf(mark)));
    parts.push({ start: open, end: close > open ? close + 1 : fix.length });
  }
  const apart: Array<{ start: number; end: number }> = [];
  for (const part of parts.sort((a, b) => a.start - b.start)) {
    const last = apart.at(-1);
    if (last && part.start <= last.end) last.end = Math.max(last.end, part.end);
    else apart.push({ ...part });
  }
  return apart;
}

/** The same parts as texts: what an agent is to read as data in this fix */
export const quotedBySite = (ruleId: string, fix: string): string[] => [...new Set(siteParts(ruleId, fix).map(({ start, end }) => fix.slice(start, end)))];
