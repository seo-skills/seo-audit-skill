/**
 * Finding an element of the rendered page again in the served HTML, where the
 * two are the same page before and after its scripts.
 *
 * Both documents are read once each and kept, so a page of ten thousand
 * elements costs one walk, however many rules ask.
 */
import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { oncePerDocument } from '../pages/page-document.js';
import { namedHidden } from '../rules/a11y/visible-text.js';

const HIDING_STYLE = /display: ?none|visibility: ?hidden/i;

/** Whether an element's own markup takes it away from every reader, or from a screen reader */
function hidesItself($: CheerioAPI, el: Element): boolean {
  const { hidden, inert, 'aria-hidden': ariaHidden, style } = el.attribs;
  return hidden !== undefined || inert !== undefined || ariaHidden === 'true' || (style !== undefined && HIDING_STYLE.test(style)) || namedHidden($, el) !== null;
}

const classesOf = (el: Element): string[] => (el.attribs['class'] ?? '').split(/\s+/).filter(Boolean);

/** What a link, an image, a frame or a field is known by, whatever its class: where it leads or what it is called */
function targetOf({ name, attribs }: Element): string | null {
  const target = attribs['href'] ?? attribs['src'] ?? (/^(?:input|select|textarea|button)$/.test(name) ? attribs['name'] : undefined);
  return target ? `${name} ${target}` : null;
}

/** The elements of one tag with the same classes, by the first of them */
interface ClassSet {
  order: number;
  names: string[];
  first: Element;
}

interface PageElements {
  hiding: ReadonlySet<Element>;
  /** The targets of what nothing hides */
  shownTargets: ReadonlySet<string>;
  /** Every element with an id, and the first one that is open */
  ids: ReadonlySet<string>;
  openById: ReadonlyMap<string, Element>;
  all: ClassIndex;
  open: ClassIndex;
}

/** Finds the first element of a tag whose classes are all among the ones asked for */
class ClassIndex {
  private readonly sets = new Map<string, ClassSet>();
  private byRarest: Map<string, ClassSet[]> | undefined;
  private readonly known = new Map<string, Element | null>();

  add(el: Element, order: number): void {
    const names = [...new Set(classesOf(el))].sort();
    if (names.length === 0) return;
    const key = `${el.name} ${names.join(' ')}`;
    if (!this.sets.has(key)) this.sets.set(key, { order, names, first: el });
  }

  /** Each set of classes under its rarest one, so `item item-7` is not among all that are an `item` */
  private index(): Map<string, ClassSet[]> {
    const uses = new Map<string, number>();
    const under = (set: ClassSet, name: string): string => `${set.first.name} ${name}`;
    for (const set of this.sets.values()) for (const name of set.names) uses.set(under(set, name), (uses.get(under(set, name)) ?? 0) + 1);
    const index = new Map<string, ClassSet[]>();
    for (const set of this.sets.values()) {
      const rarest = set.names.map((name) => under(set, name)).reduce((a, b) => (uses.get(b)! < uses.get(a)! ? b : a));
      const same = index.get(rarest);
      if (same) same.push(set);
      else index.set(rarest, [set]);
    }
    return index;
  }

  find(el: Element): Element | null {
    const names = new Set(classesOf(el));
    if (names.size === 0) return null;
    const key = `${el.name} ${[...names].join(' ')}`;
    let found = this.known.get(key);
    if (found === undefined) {
      this.byRarest ??= this.index();
      let best: ClassSet | undefined;
      for (const name of names) {
        for (const set of this.byRarest.get(`${el.name} ${name}`) ?? []) {
          if ((!best || set.order < best.order) && set.names.every((own) => names.has(own))) best = set;
        }
      }
      this.known.set(key, (found = best?.first ?? null));
    }
    return found;
  }
}

const elementsOf = oncePerDocument(($: CheerioAPI): PageElements => {
  const hiding = new Set<Element>();
  const shownTargets = new Set<string>();
  const ids = new Set<string>();
  const openById = new Map<string, Element>();
  const all = new ClassIndex();
  const open = new ClassIndex();
  const hidden = new Set<AnyNode>();
  // In document order, so what is around an element is known before it
  for (const [order, node] of $('body *').toArray().entries()) {
    const el = node as Element;
    const hides = hidesItself($, el);
    if (hides) hiding.add(el);
    if (hides || (el.parent && hidden.has(el.parent as AnyNode))) hidden.add(el);
    const target = targetOf(el);
    if (target && !hidden.has(el)) shownTargets.add(target);
    const { id } = el.attribs;
    if (id) {
      const key = `${el.name} ${id}`;
      ids.add(key);
      if (!hides && !openById.has(key)) openById.set(key, el);
    }
    all.add(el, order);
    if (!hides) open.add(el, order);
  }
  return { hiding, shownTargets, ids, openById, all, open };
});

/** Whether the served HTML has no element of the same tag and id, or the same classes */
export function isAddedByScript(served$: CheerioAPI, el: Element): boolean {
  const served = elementsOf(served$);
  const { id } = el.attribs;
  return id ? !served.ids.has(`${el.name} ${id}`) : served.all.find(el) === null;
}

/**
 * The parts a script closed: an answer of an accordion, a menu, the page behind
 * a dialog. Rules pass over what is closed, and a fault in it is still there
 * when a visitor opens it.
 *
 * `open` is the same element in the served HTML, by its id or its classes. A
 * part without one (its classes changed, or it was put around the page) is
 * closed where it holds a link, an image or a field the served HTML shows and
 * the rendered page shows nowhere; `open` is then null.
 */
export function closedByScript(served$: CheerioAPI, rendered$: CheerioAPI): Array<{ closed: Element; open: Element | null }> {
  const served = elementsOf(served$);
  const rendered = elementsOf(rendered$);
  const parts = new Map<Element, Element | null>();
  for (const closed of rendered.hiding) {
    const { id } = closed.attribs;
    const open = id ? served.openById.get(`${closed.name} ${id}`) : served.open.find(closed);
    if (open) parts.set(closed, open);
  }
  if (rendered.hiding.size > 0) {
    const passed = new Set<AnyNode>();
    for (const node of rendered$('body *').toArray()) {
      const target = targetOf(node as Element);
      if (!target || rendered.shownTargets.has(target) || !served.shownTargets.has(target)) continue;
      for (let at: AnyNode | null = node; at && !passed.has(at); at = at.parent) {
        passed.add(at);
        if (rendered.hiding.has(at as Element) && !parts.has(at as Element)) parts.set(at as Element, null);
      }
    }
  }
  return [...parts].map(([closed, open]) => ({ closed, open }));
}

const HIDING_ATTRIBUTES = ['class', 'style', 'hidden', 'inert', 'aria-hidden'] as const;

/** Open a part a script closed, as the served HTML has it. Changes the document */
export function reopen({ closed, open }: { closed: Element; open: Element | null }): void {
  const { class: classes, style } = closed.attribs;
  for (const name of HIDING_ATTRIBUTES) {
    const value = open?.attribs[name];
    if (value === undefined) delete closed.attribs[name];
    else closed.attribs[name] = value;
  }
  if (open) return;
  if (classes !== undefined) closed.attribs['class'] = classes.split(/\s+/).filter((name) => !/^(?:\w+:)?!?(?:hidden|d-none)!?$/.test(name)).join(' ');
  if (style !== undefined) closed.attribs['style'] = style.split(';').filter((one) => !HIDING_STYLE.test(one)).join(';');
}
