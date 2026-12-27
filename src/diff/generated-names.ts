/**
 * The names styled-components gave the styles of a page, read from what it
 * writes about itself.
 *
 * Its `<style data-styled>` closes the rules of each component with a marker:
 *
 *     .YyFfb{color:red;}
 *     data-styled.g36[id="sc-ezWOiH"]{content:"YyFfb,"}
 *
 * So which names are generated is known and not guessed by their look:
 * `hormb`, `sc-jKDlA-D` and `vA-dyi` are, `hero-title` in the same sheet is not.
 *
 * A name is made from the CSS and from the component's number, and the numbers
 * move whenever another component is loaded. A style is therefore known by its
 * rules: with the same rules it is the same style under any name. A style whose
 * rules were edited is matched with the one it was, so its rule is the change
 * and not each element that uses it. A style with no counterpart keeps its own
 * name, and an element moved from one style to another is a change.
 */
import type { DiffLine } from './lines.js';
import { diffSequence, intern } from './sequence.js';

/** What to write in place of each generated name of one document */
export type GeneratedNames = ReadonlyMap<string, string>;

interface Style {
  name: string;
  /** Its rules, with itself as `&` */
  rules: string;
}

const MARKER = /data-styled\.g\d+\[id="([^"]+)"\]\s*\{\s*content:\s*"([^"]*)"\s*;?\s*\}/g;
const WORD = /[A-Za-z_][\w-]*/g;
/** `sc-bdVaJa`, `Hero__Title-sc-1a2b3c-0`; an id a person chose (`componentId: 'hero'`) is not one */
const COMPONENT_ID = /^((?:.*-)?sc-)[A-Za-z0-9-]+$/;
/** Edited styles compared with each other, at most: old times new */
const MAX_COMPARED = 40_000;
/** How alike two styles are at least, from 0 to 1, to be one style before and after an edit */
const ALIKE = 0.5;

/** The names in both versions of a page; none unless both say which theirs are */
export function generatedNames(before: DiffLine[], after: DiffLine[]): [GeneratedNames, GeneratedNames] | undefined {
  const [old, now] = [read(before), read(after)];
  if (old.styles.length === 0 || now.styles.length === 0) return undefined;
  const pairs = matchStyles(old.styles, now.styles);

  const marks = new Map<string, string>();
  const markOf = (rules: string) => {
    let mark = marks.get(rules);
    if (mark === undefined) marks.set(rules, (mark = `[style ${marks.size + 1}]`));
    return mark;
  };
  for (const { name, rules } of now.styles) now.names.set(name, markOf(rules));
  const known = new Set(now.styles.map(({ rules }) => rules));
  old.styles.forEach(({ name, rules }, i) => {
    const match = pairs.get(i);
    old.names.set(name, known.has(rules) ? markOf(rules) : match === undefined ? `[style ${name}]` : markOf(now.styles[match]!.rules));
  });
  // An element can still have a class whose style the other page left out: the same name is then the same
  const [oldNames, nowNames] = [new Map(old.names), new Map(now.names)];
  for (const [name, mark] of old.names) if (!now.names.has(name)) nowNames.set(name, mark);
  for (const [name, mark] of now.names) if (!old.names.has(name)) oldNames.set(name, mark);
  return [oldNames, nowNames];
}

function read(lines: DiffLine[]): { styles: Style[]; names: Map<string, string> } {
  const names = new Map<string, string>();
  const found: Array<{ made: string[]; css: string }> = [];
  for (const css of styledSheets(lines)) {
    let from = 0;
    for (const marker of css.matchAll(MARKER)) {
      const [whole, id, content] = marker as unknown as [string, string, string];
      const component = COMPONENT_ID.exec(id);
      if (component) names.set(id, `${component[1]}[hash]`);
      found.push({ made: content.split(',').filter((name) => name !== '' && name !== id && !name.startsWith('sc-global-')), css: css.slice(from, marker.index) });
      from = marker.index + whole.length;
    }
  }
  const styles = found.flatMap(({ made, css }) => {
    const own = new Set(made);
    const rules = new Map(made.map((name): [string, string[]] => [name, []]));
    // styled-components ends each rule with this comment
    for (const rule of css.split('/*!sc*/')) {
      const words = new Set(rule.match(WORD));
      for (const name of own) {
        if (words.has(name)) rules.get(name)!.push(rule.replace(WORD, (word) => (word === name ? '&' : (names.get(word) ?? word))).trim());
      }
    }
    return made.map((name) => ({ name, rules: rules.get(name)!.join('\n') }));
  });
  return { styles, names };
}

/** The CSS of each `<style data-styled>` */
function styledSheets(lines: DiffLine[]): string[] {
  const sheets: string[][] = [];
  let open = false;
  for (const { pieces } of lines) {
    for (const { text, type } of pieces) {
      if (type === 'style') {
        if (open) sheets[sheets.length - 1]!.push(text);
      } else if (type === 'tag') {
        open = /^<style\s[^>]*\bdata-styled\b/i.test(text);
        if (open) sheets.push([]);
      }
    }
  }
  return sheets.map((parts) => parts.join(''));
}

/** For the styles whose rules the other side does not have: which one each became, by place in the lists */
function matchStyles(old: Style[], now: Style[]): Map<number, number> {
  const pairs = new Map<number, number>();
  const [inOld, inNow] = [old, now].map((styles) => new Set(styles.map(({ rules }) => rules))) as [Set<string>, Set<string>];
  const gone = [...old.keys()].filter((i) => !inNow.has(old[i]!.rules));
  const come = new Set([...now.keys()].filter((j) => !inOld.has(now[j]!.rules)));

  if (gone.length * come.size <= MAX_COMPARED) {
    const [x, y] = [old, now].map((styles) => styles.map(({ rules }) => rules));
    const [parts, others] = [new Map(gone.map((i) => [i, declarations(x![i]!)])), new Map([...come].map((j) => [j, declarations(y![j]!)]))];
    const near = gone
      .flatMap((i) => [...come].map((j) => ({ i, j, alike: likeness(parts.get(i)!, others.get(j)!) })))
      .filter(({ alike }) => alike >= ALIKE)
      .sort((a, b) => b.alike - a.alike);
    for (const { i, j } of near) {
      if (pairs.has(i) || !come.has(j)) continue;
      pairs.set(i, j);
      come.delete(j);
    }
  }

  // One style between the same two neighbours is that style, however little is left of it
  const [a, b] = intern(old.map(({ rules }) => rules), now.map(({ rules }) => rules)) as [Int32Array, Int32Array];
  let [i, j] = [0, 0];
  for (const match of [...diffSequence(a, b).matches, { before: old.length, after: now.length, length: 0 }]) {
    if (match.before - i === 1 && match.after - j === 1 && !inNow.has(old[i]!.rules) && !pairs.has(i) && come.has(j)) pairs.set(i, j);
    i = match.before + match.length;
    j = match.after + match.length;
  }
  return pairs;
}

/** What a style says, and what it speaks of: `color:red` and `color` */
const declarations = (rules: string): Set<string> => new Set(rules.split(/[{};\n]/).flatMap((part) => [part.trim(), part.split(':')[0]!.trim()]).filter((part) => part !== '' && part !== '&' && part !== '.&'));

function likeness(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const one of a) if (b.has(one)) shared++;
  return a.size + b.size === 0 ? 0 : (2 * shared) / (a.size + b.size);
}
