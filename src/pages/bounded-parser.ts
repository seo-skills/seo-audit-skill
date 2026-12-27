/**
 * parse5 with a bound on what one page can cost.
 *
 * parse5 looks through every element that is still open for most tags it
 * reads, so a page that nests without end takes quadratic time: 1 MB of open
 * `<div>` took minutes, inside one call no time limit can end. Here a tag
 * looks through a bounded number of them ({@link SEARCH_STEPS} for the whole
 * page): elements in the middle of a longer list are put aside until the ones
 * above them close.
 *
 * The document is the one parse5 gives. It can differ only on a page with
 * over 10,000 tags and over 1,024 elements open at once, and there only where
 * a tag's meaning depends on an element that was put aside (a `<div>` closing
 * a `<p>` hundreds of levels up); and past {@link MAX_REOPENED}. Nesting is
 * as written, whatever its depth.
 */
import { html as names, Parser, type Token } from 'parse5';
import { adapter, type Htmlparser2TreeAdapterMap as Nodes } from 'parse5-htmlparser2-tree-adapter';
import type { Document, Element } from 'domhandler';

/** Open elements looked at for a whole page: half a second's worth */
const SEARCH_STEPS = 100_000_000;
/** Open elements kept in view, however many tags a page has. Chrome's own limit is 512 */
const FEWEST_OPEN = 1024;
/**
 * Formatting elements a page may have opened again. Each `<p>` opens every
 * `<b>` and `<font>` that was never closed again, so 200 KB of `<p><b id=1>`,
 * `<p><b id=2>`... became 60 million elements and ended the process.
 */
const MAX_REOPENED = 500_000;
/** Attributes of one tag from which their names are kept in a set */
const MANY_ATTRIBUTES = 64;

type Stack = Parser<Nodes>['openElements'];
type Formatting = Parser<Nodes>['activeFormattingElements'];
/** parse5's `EntryType.Element`, which it does not export */
const ELEMENT_ENTRY = 1;
type Tag = Stack['tagIDs'][number];

/** Methods parse5 calls on itself and its types call private */
interface StackInside {
  _indexOfTagNames(tags: Set<Tag>, namespace: string): number;
}
interface TokenizerInside {
  currentToken: Token.TagToken;
  currentAttr: Token.Attribute;
  _leaveAttrName(): void;
}

/** How many open elements a page's tags look through */
export function openElementLimit(html: string): number {
  return Math.max(FEWEST_OPEN, Math.floor(SEARCH_STEPS / countTags(html)));
}

/** Parse a whole page into the document `cheerio.load` would make */
export function parseBounded(html: string, scriptingEnabled = true, limit = openElementLimit(html)): Document {
  const parser = new BoundedParser({ treeAdapter: adapter, scriptingEnabled });
  boundOpenElements(parser.openElements, parser.activeFormattingElements, limit);
  boundFormatting(parser.activeFormattingElements, limit);
  boundAttributes(parser.tokenizer as unknown as TokenizerInside);
  parser.tokenizer.write(html, true);
  return parser.document;
}

type Mode = Parser<Nodes>['insertionMode'];

/** The modes of the open templates, the innermost at 0 as in parse5's array, which moves all of them for each one added */
class TemplateModes {
  private readonly modes: Mode[] = [];
  get length(): number {
    return this.modes.length;
  }
  get 0(): Mode {
    return this.modes.at(-1)!;
  }
  set 0(mode: Mode) {
    this.modes[this.modes.length - 1] = mode;
  }
  unshift(mode: Mode): void {
    this.modes.push(mode);
  }
  shift(): void {
    this.modes.pop();
  }
}

class BoundedParser extends Parser<Nodes> {
  private reopened = 0;
  override tmplInsertionModeStack = new TemplateModes() as unknown as Mode[];

  /** As parse5 does it, while the page has some of {@link MAX_REOPENED} left */
  override _reconstructActiveFormattingElements(): void {
    const { entries } = this.activeFormattingElements;
    if (entries.length === 0) return;
    const open = entries.findIndex((entry) => !('element' in entry) || this.openElements.contains(entry.element));
    const closed = open === -1 ? entries.length : open;
    this.reopened += closed;
    if (this.reopened > MAX_REOPENED) {
      entries.splice(0, closed);
      return;
    }
    for (let i = closed - 1; i >= 0; i--) {
      const entry = entries[i]!;
      if (!('element' in entry)) continue;
      this._insertElement(entry.token, adapter.getNamespaceURI(entry.element));
      entry.element = this.openElements.current as Element;
    }
  }
}

/** Every `<` could open an element */
function countTags(html: string): number {
  let count = 1;
  for (let at = html.indexOf('<'); at !== -1; at = html.indexOf('<', at + 1)) count++;
  return count;
}

/**
 * Keep the outermost and the innermost open elements in view and put those
 * between them aside, half of `limit` at a time. They come back when the ones
 * above are closed, and when a tag closes down to one of them, so what is
 * closed is always what parse5 would close.
 */
function boundOpenElements(stack: Stack, formatting: Formatting, limit: number): void {
  const outermost = limit >> 2;
  const chunk = limit >> 1;
  const spare = limit >> 3;
  /** Put aside, the innermost last; all of them go between `gap - 1` and `gap` */
  const aside: Array<{ items: Stack['items']; tagIDs: Tag[] }> = [];
  const isAside = new Set<Stack['items'][number]>();
  let gap = 0;

  const hide = (): void => {
    if (aside.length === 0) gap = outermost;
    // The one on top is the current element
    const count = Math.min(chunk, stack.stackTop - gap);
    if (count <= 0) return;
    const items = stack.items.splice(gap, count);
    aside.push({ items, tagIDs: stack.tagIDs.splice(gap, count) });
    for (const item of items) isAside.add(item);
    stack.stackTop -= count;
  };
  /** Bring the innermost ones back. The current element must stay above them */
  const restore = (): number => {
    const { items, tagIDs } = aside.pop()!;
    stack.items = [...stack.items.slice(0, gap), ...items, ...stack.items.slice(gap, stack.stackTop + 1)];
    stack.tagIDs = [...stack.tagIDs.slice(0, gap), ...tagIDs, ...stack.tagIDs.slice(gap, stack.stackTop + 1)];
    for (const item of items) isAside.delete(item);
    stack.stackTop += items.length;
    return items.length;
  };
  /** They are closed with everything above them */
  const closeAside = (): void => {
    for (const { items, tagIDs } of aside) {
      tagIDs.forEach((tag, i) => {
        if (tag !== names.TAG_ID.TEMPLATE || adapter.getNamespaceURI(items[i] as Element) !== names.NS.HTML) return;
        stack.tmplCount = Math.max(0, stack.tmplCount - 1);
      });
    }
    aside.length = 0;
    isAside.clear();
  };

  const push = stack.push.bind(stack);
  stack.push = (element, tag) => {
    push(element, tag);
    if (stack.stackTop >= limit) hide();
  };
  const pop = stack.pop.bind(stack);
  stack.pop = () => {
    if (aside.length > 0 && stack.stackTop < gap + spare) restore();
    pop();
  };
  const shortenToLength = stack.shortenToLength.bind(stack);
  stack.shortenToLength = (length) => {
    if (aside.length > 0) {
      if (length < gap) closeAside();
      else if (length < gap + spare) length += restore();
    }
    shortenToLength(length);
  };
  const popUntilTagNamePopped = stack.popUntilTagNamePopped.bind(stack);
  stack.popUntilTagNamePopped = (tag) => {
    while (aside.length > 0 && stack.tagIDs.lastIndexOf(tag, stack.stackTop) < gap) restore();
    popUntilTagNamePopped(tag);
  };
  // Asked for to close down to what it finds
  const inside = stack as unknown as StackInside;
  const indexOfTagNames = inside._indexOfTagNames.bind(stack);
  inside._indexOfTagNames = (tags, namespace) => {
    let index = indexOfTagNames(tags, namespace);
    while (aside.length > 0 && index < gap) {
      restore();
      index = indexOfTagNames(tags, namespace);
    }
    return index;
  };
  const insertAfter = stack.insertAfter.bind(stack);
  stack.insertAfter = (reference, element, tag) => {
    if (aside.length > 0 && stack.items.lastIndexOf(reference, stack.stackTop) < gap) gap++;
    insertAfter(reference, element, tag);
  };
  const remove = stack.remove.bind(stack);
  stack.remove = (element) => {
    if (isAside.delete(element)) {
      const holder = aside.find(({ items }) => items.includes(element))!;
      const at = holder.items.indexOf(element);
      holder.items.splice(at, 1);
      holder.tagIDs.splice(at, 1);
      return;
    }
    const index = stack.items.lastIndexOf(element, stack.stackTop);
    if (aside.length > 0 && index >= 0 && index < gap) gap--;
    remove(element);
  };
  const contains = stack.contains.bind(stack);
  stack.contains = (element) => isAside.has(element) || contains(element);
  // `</b>` looks for the last <b> among the elements in view: one put aside counts as out of its scope
  const inScope = formatting.getElementEntryInScopeWithTagName.bind(formatting);
  formatting.getElementEntryInScopeWithTagName = (tag) => {
    const entry = inScope(tag);
    return entry && isAside.has(entry.element) ? null : entry;
  };
}

/**
 * The list of formatting elements a page left open, with a mark for each cell
 * or `<object>` around them: `limit` entries at most, the newest first, and
 * each new one compared without building the attribute lists of all.
 */
function boundFormatting(list: Formatting, limit: number): void {
  const makeRoom = (): void => {
    if (list.entries.length >= limit) list.entries.length = limit - 1;
  };
  const insertMarker = list.insertMarker.bind(list);
  list.insertMarker = () => {
    makeRoom();
    insertMarker();
  };
  // Three alike are kept: a fourth takes the place of the first of them
  list.pushElement = (element, token) => {
    const { entries } = list;
    const attributes = new Map(token.attrs.map(({ name, value }) => [name, value]));
    let alike = 0;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]!;
      if (!('element' in entry)) break;
      const { tagName, attrs } = entry.token;
      if (tagName !== token.tagName || attrs.length !== token.attrs.length) continue;
      if (!attrs.every(({ name, value }) => attributes.get(name) === value)) continue;
      if (++alike === 3) {
        entries.splice(i, 1);
        break;
      }
    }
    makeRoom();
    entries.unshift({ type: ELEMENT_ENTRY, element, token });
  };
}

/** Whether a tag has an attribute already is looked up, not searched for, once it has very many */
function boundAttributes(tokenizer: TokenizerInside): void {
  const leaveAttrName = tokenizer._leaveAttrName.bind(tokenizer);
  let tag: Token.TagToken | undefined;
  let seen = new Set<string>();
  tokenizer._leaveAttrName = () => {
    const { currentToken: token, currentAttr: attribute } = tokenizer;
    if (token.attrs.length < MANY_ATTRIBUTES) return leaveAttrName();
    if (token !== tag) {
      tag = token;
      seen = new Set(token.attrs.map(({ name }) => name));
    }
    if (seen.has(attribute.name)) return;
    seen.add(attribute.name);
    token.attrs.push(attribute);
  };
}
