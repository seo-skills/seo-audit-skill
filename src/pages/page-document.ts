/**
 * What rules read again and again from one parsed page, worked out once.
 *
 * Some 400 rules read the same document. They ask it about 670 selectors, of
 * which 440 are distinct, and cheerio walks the whole tree for each; several
 * collect the same visible text. Everything here is kept per document, in a
 * WeakMap or on the document's own functions, so it goes when the document
 * does (a crawled page's when its scoring ends, see `crawler/park.ts`).
 *
 * All of it rests on one rule: nobody changes a page's document. A rule that
 * needs a changed one clones it first. `page-document.test.ts` runs every
 * rule and checks the document afterwards.
 */
import type { Cheerio, CheerioAPI } from 'cheerio';
import type { AnyNode, Document, Element } from 'domhandler';

/**
 * `compute($)`, once per document. For a value read from the document alone;
 * the callers share it, so it must not be modified.
 */
export function oncePerDocument<T>(compute: ($: CheerioAPI) => T): ($: CheerioAPI) => T {
  const known = new WeakMap<CheerioAPI, { value: T }>();
  return ($) => {
    let entry = known.get($);
    if (!entry) known.set($, (entry = { value: compute($) }));
    return entry.value;
  };
}

/** `a`, `a[href]`, `img[src=""]`, `div.row`, `section#top`: a tag, then attributes, classes and an id */
const COMPOUND = /[a-z][a-z0-9-]*(?:\[[a-z][\w-]*(?:[~|^$*]?=(?:"[^"\\]*"|'[^'\\]*'))?(?: i)?\]|[.#][A-Za-z_][\w-]*)*/y;
const COMBINATOR = /\s*>\s*|\s+/y;
const COMMA = /\s*,\s*/y;
const TAG_NAME = /^[a-z][a-z0-9-]*/;

/**
 * The tags a selector's matches can have, or null when the selector has a
 * part this does not read (a pseudo-class, a bare `[attribute]` or `.class`,
 * a sibling combinator). Null only costs time: every element is then tested.
 */
export function subjectTags(selector: string): string[] | null {
  const tags = new Set<string>();
  let at = 0;
  const read = (pattern: RegExp): string | null => {
    pattern.lastIndex = at;
    const match = pattern.exec(selector);
    if (!match) return null;
    at = pattern.lastIndex;
    return match[0];
  };
  for (;;) {
    let subject = read(COMPOUND);
    if (subject === null) return null;
    while (at < selector.length && read(COMMA) === null) {
      if (read(COMBINATOR) === null) return null;
      subject = read(COMPOUND);
      if (subject === null) return null;
    }
    tags.add(TAG_NAME.exec(subject)![0]);
    if (at < selector.length) continue;
    // A selector ending in a comma is an error for cheerio to report
    return selector.trimEnd().endsWith(',') ? null : [...tags];
  }
}

/**
 * Selectors whose answer is not a test of each element on its own: cheerio's
 * positions in the result (`:first`, `:eq(2)`), what depends on the element
 * the search starts from (`:scope`, a leading `>`). `:first-child` and
 * `:nth-child()` match too, needlessly; no rule needs them fast.
 */
export const NOT_A_TEST = /:(?:first|last|eq|gt|lt|nth|even|odd|scope|root)|(?:^|[,(])\s*[>+~]/;

const indexed = new WeakSet<CheerioAPI>();

/** From this many times on, `closest(selector)` looks its answer up: one search of the page costs more than a few climbs */
const ASKED_OFTEN = 8;

/**
 * Make `$('selector')` over the whole document answer from memory the second
 * time, and the first time test only the elements it could match, from one
 * list of the document's elements instead of a new walk through its nodes.
 *
 * The same for `$(el).closest('selector')`, which rules ask of every link or
 * image: whether an ancestor is among the matches, not a test of each ancestor.
 *
 * Results are those of cheerio, in document order. Selections under an
 * element (`$(el).find(...)`) are untouched. Returns the same `$`.
 */
export function indexSelections($: CheerioAPI): CheerioAPI {
  if (indexed.has($)) return $;
  indexed.add($);
  const root = $.root()[0] as Document;
  const prototype = $.prototype as Cheerio<AnyNode>;
  const find = prototype.find;
  const answers = new Map<string, Element[]>();
  /** Every element, in document order */
  let elements: Element[] | undefined;
  /** The same wrapped once: wrapping and copying thousands of elements costs more than testing them */
  let everything: Cheerio<Element> | undefined;
  /** The same by tag name, each list in document order */
  const byTag = new Map<string, Element[]>();
  /** An element's place in the document, to merge the lists of several tags */
  const order = new Map<Element, number>();

  const candidates = (tags: string[] | null): Cheerio<Element> => {
    if (!elements || !everything) {
      const all = (elements = find.call($.root(), '*').toArray() as Element[]);
      everything = Object.assign($(all), { toArray: () => all });
      for (const el of elements) {
        order.set(el, order.size);
        const list = byTag.get(el.name);
        if (list) list.push(el);
        else byTag.set(el.name, [el]);
      }
    }
    if (!tags) return everything;
    const lists = tags.map((tag) => byTag.get(tag) ?? []).filter((list) => list.length > 0);
    if (lists.length < 2) return $(lists[0] ?? []);
    return $(lists.flat().sort((a, b) => order.get(a)! - order.get(b)!));
  };

  prototype.find = function (this: Cheerio<AnyNode>, selector?: unknown) {
    if (typeof selector !== 'string' || this.length !== 1 || this[0] !== root) {
      return find.call(this, selector as string);
    }
    let nodes = answers.get(selector);
    if (!nodes) {
      if (NOT_A_TEST.test(selector)) nodes = find.call(this, selector).toArray() as Element[];
      else {
        const tags = subjectTags(selector);
        const possible = candidates(tags);
        // A bare tag needs no test
        const bare = tags?.length === 1 && tags[0] === selector;
        nodes = (bare ? possible : possible.filter(selector)).toArray();
      }
      answers.set(selector, nodes);
    }
    return this._make(nodes);
  } as typeof find;

  const closest = prototype.closest;
  const asked = new Map<string, number>();
  const matches = new Map<string, Set<AnyNode>>();
  prototype.closest = function (this: Cheerio<AnyNode>, selector?: unknown) {
    if (typeof selector !== 'string' || selector === '' || NOT_A_TEST.test(selector)) return closest.call(this, selector as string);
    let matching = matches.get(selector);
    if (!matching) {
      const times = (asked.get(selector) ?? 0) + 1;
      asked.set(selector, times);
      if (times < ASKED_OFTEN) return closest.call(this, selector);
      matches.set(selector, (matching = new Set($(selector).toArray())));
    }
    const found = new Set<AnyNode>();
    for (const start of this.toArray()) {
      let at: AnyNode | null = start;
      while (at && at.type !== 'root' && !matching.has(at)) at = at.parent;
      // Under a <template>, a document of its own, or cut from the page
      if (!at || (at.type === 'root' && at !== root)) return closest.call(this, selector);
      if (at !== root) found.add(at);
    }
    return this._make([...found] as Element[]);
  } as typeof closest;
  return $;
}
