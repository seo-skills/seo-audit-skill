/**
 * Styles a build wrote at another place in the sheet.
 *
 * styled-components and Emotion write the rules of a component where the build
 * happened to load it. The next build loads it earlier or later, and the same
 * rules are a removed block at one place and an added one at another. Here the
 * older page's blocks are put in the order of the newer one before the two are
 * compared, so such a block stands beside itself; its lines are told that they
 * moved, and are counted as noise.
 *
 * Only blocks the tool itself marks are moved: the rules before a
 * `data-styled.g36[id="…"]` marker, and those of a class that the
 * `data-emotion="css 1q2w3e …"` of its sheet names. Any other CSS stays where
 * it is. So does a block whose place decides how the page looks: one that sets
 * a property for the same element as another block it changed places with.
 */
import { lineKey, type DiffLine } from './lines.js';
import { diffSequence, intern } from './sequence.js';

/** The lines of one component: `from` to `to`, places in the page's lines */
interface Block {
  from: number;
  to: number;
  /** What it says, with generated names replaced; equal in two builds of the same rules. Null for CSS the tool does not mark. */
  rules: string | null;
  /** The styles it is of, whatever they say; null when only its rules tell */
  names: string | null;
}

const GENERATED_SHEET = /^<style\s[^>]*\bdata-(?:styled|emotion)\b/i;

/** The tag of a generated sheet on a line of its own: any block can come first in it */
export function separateSheets(lines: DiffLine[]): DiffLine[] {
  return lines.flatMap((line) => {
    const [tag, ...css] = line.pieces;
    if (css.length === 0 || tag!.type !== 'tag' || !GENERATED_SHEET.test(tag!.text)) return [line];
    const [head, rest] = [tag!.text, line.raw.slice(tag!.text.length)];
    const lead = /^\s*/.exec(rest)![0];
    return [
      { ...line, raw: head, pieces: [tag!] },
      { ...line, raw: rest, pieces: css, number: line.number + (`${head}${lead}`.split('\n').length - 1) },
    ];
  });
}

/** The older page's lines with moved blocks put where the newer page has them, each of their lines marked `moved` */
export function settleMoved(old: DiffLine[], now: DiffLine[]): DiffLine[] {
  const [sheets, others] = [sheetsOf(old), sheetsOf(now)];
  let settled = old;
  sheets.forEach((blocks, n) => {
    const order = others[n] && settle(blocks, others[n]!, old, now);
    if (!order) return;
    if (settled === old) settled = [...old];
    // The blocks of a sheet follow each other without a line between
    let at = blocks[0]!.from;
    for (const { block, moved } of order) {
      for (let i = block.from; i < block.to; i++) {
        if (moved) old[i]!.moved = true;
        settled[at++] = old[i]!;
      }
    }
  });
  return settled;
}

/** The old blocks in their new order; undefined when none moved */
function settle(blocks: Block[], others: Block[], old: DiffLine[], now: DiffLine[]): Array<{ block: Block; moved: boolean }> | undefined {
  const became = matchBlocks(blocks, others);
  const kept = [...became.keys()].sort((a, b) => a - b);
  // Those whose order held; the least that is not among them moved
  const stayed = new Set<number>();
  const places = [...became.values()].sort((a, b) => a - b);
  for (const match of diffSequence(kept.map((i) => became.get(i)!), places).matches) {
    for (let n = 0; n < match.length; n++) stayed.add(kept[match.before + n]!);
  }
  const moved = new Set(kept.filter((i) => !stayed.has(i)));
  if (moved.size === 0) return undefined;
  for (const i of orderMatters(blocks, old, became)) moved.delete(i);
  const from = new Map([...became].map(([i, j]) => [j, i]));
  for (const j of orderMatters(others, now, from)) moved.delete(from.get(j)!);
  if (moved.size === 0) return undefined;

  // What did not move is in its old order, each moved block behind the one the newer page has it behind
  const behind = new Map<number, number[]>();
  let last = -1;
  others.forEach((_, j) => {
    const i = from.get(j);
    if (i === undefined) return;
    if (stayed.has(i)) last = i;
    else if (moved.has(i)) behind.set(last, [...(behind.get(last) ?? []), i]);
  });
  const order = [...(behind.get(-1) ?? [])];
  blocks.forEach((_, i) => {
    if (!moved.has(i)) order.push(i, ...(behind.get(i) ?? []));
  });
  return order.map((i) => ({ block: blocks[i]!, moved: moved.has(i) }));
}

/** Which old block is which new one: by its rules, then, for one that was edited, by its styles */
function matchBlocks(blocks: Block[], others: Block[]): Map<number, number> {
  const became = new Map<number, number>();
  const taken = new Set<number>();
  for (const key of ['rules', 'names'] as const) {
    const places = new Map<string, number[]>();
    others.forEach((block, j) => {
      const name = block[key];
      if (name !== null && !taken.has(j)) places.set(name, [...(places.get(name) ?? []), j]);
    });
    blocks.forEach((block, i) => {
      const name = block[key];
      const j = became.has(i) || name === null ? undefined : places.get(name)?.shift();
      if (j === undefined) return;
      became.set(i, j);
      taken.add(j);
    });
  }
  return became;
}

/** The generated style sheets of a page that can be cut into blocks at the ends of lines */
function sheetsOf(lines: DiffLine[]): Block[][] {
  const sheets: Block[][] = [];
  let open: { from: number; names: ReadonlySet<string> | null } | undefined;
  const close = (to: number) => {
    if (open) {
      const { from, names } = open;
      const blocks = names ? emotionBlocks(lines, from, to, names) : styledBlocks(lines, from, to);
      sheets.push(blocks);
    }
    open = undefined;
  };
  lines.forEach((line, i) => {
    const tag = line.pieces[0]!;
    if (tag.type !== 'tag') return;
    close(i);
    const emotion = /^<style\s[^>]*\bdata-emotion=["']([^"']*)["']/i.exec(tag.text);
    if (emotion) {
      const [key, ...hashes] = emotion[1]!.trim().split(/\s+/);
      open = { from: i + 1, names: new Set(hashes.map((hash) => `${key}-${hash}`)) };
    } else if (/^<style\s[^>]*\bdata-styled\b/i.test(tag.text)) open = { from: i + 1, names: null };
  });
  close(lines.length);
  return sheets;
}

const block = (lines: DiffLine[], from: number, to: number, names: string | null): Block => ({
  from,
  to,
  rules: lines.slice(from, to).map((line) => lineKey(line)).join('\n'),
  names,
});

/** Each block ends with the marker of its component */
function styledBlocks(lines: DiffLine[], first: number, end: number): Block[] {
  const blocks: Block[] = [];
  let from = first;
  let names: string | null = null;
  for (let i = first; i < end; i++) {
    const text = lines[i]!.raw.trim();
    if (/^content:\s*"/.test(text) && /^data-styled\.g\d+\[/.test(lines[i - 1]?.raw.trim() ?? '')) names = lineKey(lines[i]!);
    else if (names !== null && text.endsWith('/*!sc*/')) {
      blocks.push(block(lines, from, i + 1, names));
      from = i + 1;
      names = null;
    }
  }
  return blocks;
}

/** Each block is the rules of one class, which stand together */
function emotionBlocks(lines: DiffLine[], first: number, end: number, names: ReadonlySet<string>): Block[] {
  const blocks: Block[] = [];
  let depth = 0;
  let from = first;
  let owner: string | undefined;
  let last: string | undefined;
  for (let i = first; i < end; i++) {
    const css = cssOf(lines[i]!);
    owner ??= css.match(/[\w-]+/g)?.find((word) => names.has(word));
    depth += css.split('{').length - css.split('}').length;
    if (depth > 0) continue;
    // A whole rule: one more of the block before it, or the first of the next
    const start = blocks[blocks.length - 1];
    if (owner !== undefined && owner === last && start) start.to = i + 1;
    else blocks.push({ from, to: i + 1, rules: owner === undefined ? null : '', names: null });
    last = owner;
    owner = undefined;
    from = i + 1;
  }
  return blocks.map((one) => (one.rules === null ? one : block(lines, one.from, one.to, null)));
}

const cssOf = (line: DiffLine): string => line.pieces.map(({ text, type }) => (type === 'style' ? text : '')).join('');

/** What a block sets for one target: a class, or an element inside an element of a class */
interface Rule {
  block: number;
  /** For an element: the class it is in; empty when it only stands beside one */
  inside: string;
  sets: Array<readonly [property: string, value: string]>;
}

/** Properties that set others whose name does not start with theirs */
const SHORTHANDS: Record<string, RegExp> = { font: /^line-height$/, inset: /^(?:top|right|bottom|left)$/, 'flex-flow': /^flex-/, all: /./ };
/** Whether the one property sets the other too: `margin` and `margin-top`; any two of a border may */
const overlap = (one: string, other: string): boolean => other.startsWith(`${one}-`) || (one.startsWith('border-') && other.startsWith('border-')) || (SHORTHANDS[one]?.test(other) ?? false);

const VOID = new Set('area base br col embed hr img input link meta source track wbr'.split(' '));

/** Blocks that changed places with one that sets the same property, to something else, for the same element of the page */
function orderMatters(blocks: Block[], lines: DiffLine[], became: ReadonlyMap<number, number>): Set<number> {
  const [ofClass, ofElement] = [new Map<string, Rule[]>(), new Map<string, Rule[]>()];
  const add = (rules: Map<string, Rule[]>, target: string, rule: Rule) => {
    const known = rules.get(target);
    if (known) known.push(rule);
    else rules.set(target, [rule]);
  };
  blocks.forEach(({ from, to }, block) => {
    if (!became.has(block)) return;
    const css = lines.slice(from, to).map(cssOf).join('').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selectors, body] of css.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
      const sets = body!.split(';').flatMap((one): Rule['sets'] => {
        const colon = one.indexOf(':');
        return colon > 0 ? [[one.slice(0, colon).trim(), one.slice(colon + 1).trim()]] : [];
      });
      for (const selector of selectors!.replace(/\([^)]*\)/g, '').split(',')) {
        const inside = selector.match(/\.[\w-]+/g)?.pop()?.slice(1);
        if (inside === undefined || selector.trim().startsWith('data-styled.')) continue;
        const target = selector.trim().split(/[\s>+~]+/).pop()!;
        const classes = target.match(/\.[\w-]+/g);
        if (classes) for (const name of classes) add(ofClass, name.slice(1), { block, inside, sets });
        else add(ofElement, target.replace(/[:[].*/, '').toLowerCase() || '*', { block, inside: /[+~]/.test(selector) ? '' : inside, sets });
      }
    }
  });

  const found = new Set<number>();
  const clash = (a: Rule, b: Rule): boolean =>
    a.block !== b.block &&
    a.block < b.block !== became.get(a.block)! < became.get(b.block)! &&
    a.sets.some(([p, x]) => b.sets.some(([q, y]) => (p === q ? x !== y : overlap(p, q) || overlap(q, p))));
  const clashes = (rules: Rule[]) => rules.flatMap((a, n) => rules.slice(n + 1).flatMap((b) => (clash(a, b) ? [[a, b] as const] : [])));
  const suspects = new Map([...ofElement].map(([name, rules]) => [name, clashes(rules)] as const).filter(([, pairs]) => pairs.length > 0));

  const seen = new Set<string>();
  const open: Array<{ name: string; classes: string[] }> = [];
  /** How many open elements have each class */
  const around = new Map([['', 1]]);
  const count = (classes: string[], by: 1 | -1) => classes.forEach((name) => around.set(name, (around.get(name) ?? 0) + by));
  for (const { text, type } of lines.flatMap((line) => line.pieces)) {
    const tag = type === 'tag' ? /^<(\/?)([a-z][^\s/>]*)/i.exec(text) : null;
    if (!tag) continue;
    const name = tag[2]!.toLowerCase();
    if (tag[1]) {
      // One that was never opened closes nothing; one left open ends with what it is in
      const at = open.map((one) => one.name).lastIndexOf(name);
      if (at >= 0) for (const one of open.splice(at)) count(one.classes, -1);
      continue;
    }
    for (const target of [name, '*']) {
      for (const [a, b] of suspects.get(target) ?? []) if (around.get(a.inside) && around.get(b.inside)) found.add(a.block).add(b.block);
    }
    const list = /\sclass=(?:"([^"]*)"|'([^']*)')/i.exec(text);
    const written = list?.[1] ?? list?.[2] ?? '';
    const classes = written.split(/\s+/).filter(Boolean);
    if (classes.length > 1 && !seen.has(written)) {
      seen.add(written);
      for (const [a, b] of clashes(classes.flatMap((one) => ofClass.get(one) ?? []))) found.add(a.block).add(b.block);
    }
    if (VOID.has(name) || text.endsWith('/>')) continue;
    open.push({ name, classes });
    count(classes, 1);
  }
  return found;
}
