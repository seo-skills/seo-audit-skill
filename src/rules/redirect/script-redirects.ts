/**
 * Finds the places in an inline script that change the page's address, and
 * tells those that run as the page loads from those that wait for the visitor.
 *
 * `location.href = '/arama?term=' + q` in a search form's submit handler, or
 * `window.location.hash` read by a menu, sends nobody away. A redirect is an
 * address changed while the page loads: at the top of a script, in a function
 * that runs at once, on DOMContentLoaded or load, after a timeout, or in a
 * named function that one of those calls.
 *
 * The script is read as text, brace by brace: no parser ships with the CLI, and
 * a script that does not parse still runs in the browser up to its error. What
 * cannot be placed counts as running while the page loads.
 */

/** A change of address. Reading `location.search`, comparing it and `location.hash = ...` are none */
const CHANGES_ADDRESS =
  /(?:(?<![\w$.])(?:(?:window|document|self|top|parent)\s*\.\s*)?location(?:\s*\.\s*href)?\s*=(?![=>])|(?<![\w$])location\s*\.\s*(?:replace|assign)\s*\()/g;

/** Events that come by themselves while a page loads */
const LOAD_EVENT = /^(?:load|DOMContentLoaded|readystatechange|pageshow)$/;

/** Calls whose function waits for the visitor: `.on('click', `, `.submit(` */
const VISITOR_CALL = /\.\s*(?:click|dblclick|submit|change|keyup|keydown|keypress|focus|blur|hover|input|mousedown|mouseup|mouseenter|scroll|resize)\s*\(\s*$/;

type Mode = 'load' | 'later' | { name: string };

interface Block {
  start: number;
  end: number;
  /** Set for a function body: when it runs, seen from the code around it */
  mode: Mode | null;
  parent: Block | null;
}

/** The script with comments, regular expressions and the text of strings blanked, same length */
function codeOnly(script: string): string {
  const out = script.split('');
  const blank = (from: number, to: number) => {
    for (let i = from; i < to; i++) if (out[i] !== '\n') out[i] = ' ';
  };
  /** For each open `${`: how many braces are open inside it */
  const templates: number[] = [];
  let i = 0;
  let lastCode = '';
  const readTemplate = (from: number): number => {
    let at = from;
    while (at < script.length) {
      if (script[at] === '\\') at += 2;
      else if (script[at] === '`') {
        blank(from, at);
        return at + 1;
      } else if (script[at] === '$' && script[at + 1] === '{') {
        blank(from, at + 2);
        templates.push(0);
        return at + 2;
      } else at++;
    }
    blank(from, script.length);
    return script.length;
  };
  while (i < script.length) {
    const c = script[i];
    const next = script[i + 1];
    if (c === '/' && (next === '/' || next === '*')) {
      const close = next === '/' ? script.indexOf('\n', i) : script.indexOf('*/', i + 2);
      const end = close === -1 ? script.length : next === '/' ? close : close + 2;
      blank(i, end);
      i = end;
      continue;
    }
    if (c === '"' || c === "'") {
      let end = i + 1;
      while (end < script.length && script[end] !== c && script[end] !== '\n') end += script[end] === '\\' ? 2 : 1;
      blank(i + 1, Math.min(end, script.length));
      i = end + 1;
      lastCode = c;
      continue;
    }
    if (c === '`') {
      i = readTemplate(i + 1);
      lastCode = '`';
      continue;
    }
    // A slash after an operator or an opening bracket starts a regular expression
    if (c === '/' && (lastCode === '' || /[=(,:;!&|?{}[+\-*%<>~^]/.test(lastCode) || /\breturn\s*$/.test(script.slice(Math.max(0, i - 12), i)))) {
      let end = i + 1;
      let inClass = false;
      while (end < script.length && script[end] !== '\n' && (inClass || script[end] !== '/')) {
        if (script[end] === '\\') end++;
        else if (script[end] === '[') inClass = true;
        else if (script[end] === ']') inClass = false;
        end++;
      }
      blank(i + 1, Math.min(end, script.length));
      i = end + 1;
      lastCode = '/';
      continue;
    }
    if (templates.length > 0) {
      if (c === '{') templates[templates.length - 1]++;
      else if (c === '}' && templates[templates.length - 1]-- === 0) {
        templates.pop();
        out[i] = ' ';
        i = readTemplate(i + 1);
        lastCode = '`';
        continue;
      }
    }
    if (!/\s/.test(c)) lastCode = c;
    i++;
  }
  return out.join('');
}

/** How far before a function its call or its name is looked for */
const LOOK_BACK = 200;

/** When a function runs, from the code before it (`head`) and the character after its body */
function modeOf(head: string, rawHead: string, name: string | undefined, isDeclaration: boolean): Mode {
  if (isDeclaration && name) return { name };
  // form.addEventListener('submit', ...), $(form).on('submit', '.a', ...)
  const listener = /(?:\baddEventListener|\battachEvent|\.\s*(?:on|one|bind|live|delegate))\s*\(\s*(?:["'] *["']\s*,\s*|[\w$.]+\s*,\s*)*$/.exec(head);
  if (listener) {
    const event = /\(\s*["'`]([^"'`]*)["'`]/.exec(rawHead.slice(listener.index))?.[1];
    if (event === undefined) return 'later';
    return event.split(/\s+/).some((one) => LOAD_EVENT.test(one.replace(/^on/, '').split('.')[0])) ? 'load' : 'later';
  }
  if (VISITOR_CALL.test(head)) return 'later';
  // window.onload = ..., button.onclick = ..., go = ..., { go: ... }
  const assigned = /([\w$]+)\s*[=:]\s*$/.exec(head)?.[1];
  if (assigned) {
    if (/^on[a-z]+$/.test(assigned)) return LOAD_EVENT.test(assigned.slice(2)) ? 'load' : 'later';
    return { name: assigned };
  }
  return 'load';
}

/** The blocks of a script, innermost last for any position */
function blocksOf(code: string, script: string): Block[] {
  const blocks: Block[] = [];
  const open: Block[] = [];
  const add = (start: number, end: number, mode: Mode | null): Block => {
    const block = { start, end, mode, parent: open.at(-1) ?? null };
    blocks.push(block);
    return block;
  };
  for (let i = 0; i < code.length; i++) {
    // `() => location.href = x`, a body without braces, ends with its statement or its call
    if (code[i] === '=' && code[i + 1] === '>') {
      const body = /\S/.exec(code.slice(i + 2, i + 2 + LOOK_BACK));
      if (!body || body[0] === '{') continue;
      let depth = 0;
      let end = i + 2;
      for (; end < code.length; end++) {
        if (/[([{]/.test(code[end])) depth++;
        else if (/[)\]}]/.test(code[end]) && depth-- === 0) break;
        else if (depth === 0 && /[;,]/.test(code[end])) break;
      }
      const { head, rawHead } = beforeArrow(code, script, i);
      add(i, end, modeOf(head, rawHead, undefined, false));
    } else if (code[i] === '{') {
      open.push(add(i, code.length, functionMode(code, script, i)));
    } else if (code[i] === '}') {
      const block = open.pop();
      if (block) block.end = i;
    }
  }
  return blocks;
}

/** The code before an arrow function's parameters */
function beforeArrow(code: string, script: string, arrow: number): { head: string; rawHead: string } {
  const from = Math.max(0, arrow - LOOK_BACK);
  const head = code.slice(from, arrow).replace(/(?:\basync\s*)?(?:\([^()]*\)|[\w$]+)\s*$/, '');
  return { head, rawHead: script.slice(from, from + head.length) };
}

/** When the function whose body opens at `brace` runs; null for a brace that opens no function */
function functionMode(code: string, script: string, brace: number): Mode | null {
  const from = Math.max(0, brace - LOOK_BACK);
  const before = code.slice(from, brace);
  if (/=>\s*$/.test(before)) {
    const { head, rawHead } = beforeArrow(code, script, from + before.lastIndexOf('=>'));
    return modeOf(head, rawHead, undefined, false);
  }
  const written = /(?:\basync\s+)?\bfunction\b\s*\*?\s*([\w$]*)\s*\([^()]*\)\s*$/.exec(before);
  if (written) {
    const head = before.slice(0, written.index);
    const isDeclaration = written[1] !== '' && /(?:^|[;{}\n])\s*$/.test(head);
    return modeOf(head, script.slice(from, from + head.length), written[1] || undefined, isDeclaration);
  }
  // `go() {` in an object or a class; `if (...) {` and its like are no function
  const method = /(?:^|[{},;])\s*(?:async\s+)?([\w$]+)\s*\([^()]*\)\s*$/.exec(before);
  return method && !/^(?:if|for|while|switch|catch|with)$/.test(method[1]) ? { name: method[1] } : null;
}

/** `location.hash`, or a variable that holds it */
const HASH = '(?:(?:window|document|self)\\s*\\.\\s*)?location\\s*\\.\\s*hash';

/** The condition of the `if (...)` a piece of code ends with, as written; undefined when it ends with none */
function conditionBefore(code: string, script: string, at: number): string | undefined {
  let end = at - 1;
  while (end >= 0 && /\s/.test(code[end])) end--;
  if (code[end] !== ')') return undefined;
  let depth = 0;
  for (let i = end; i >= 0; i--) {
    if (code[i] === ')') depth++;
    else if (code[i] === '(' && --depth === 0) return /\bif\s*$/.test(code.slice(Math.max(0, i - 12), i)) ? script.slice(i + 1, end) : undefined;
  }
  return undefined;
}

/**
 * Whether a condition holds only for an address with a certain #fragment:
 * `old.includes(location.hash)`, `hash === '#team'`. A crawler requests no
 * fragment, so what follows never runs for it. `!location.hash` is the
 * opposite, and an `||` may hold without one.
 */
function needsFragment(condition: string, fragments: string[]): boolean {
  if (condition.includes('||')) return false;
  const hash = `(?:${[HASH, ...fragments.map((name) => `(?<![\\w$.])${name.replace(/\$/g, '\\$&')}(?![\\w$])`)].join('|')})`;
  const holds = new RegExp(
    `^(?:${hash}(?:\\s*\\.\\s*length(?:\\s*>\\s*\\d+)?)?|[\\w$.]+\\.(?:includes|has)\\(\\s*${hash}\\s*\\)|${hash}\\s*\\.\\s*(?:startsWith|includes|match)\\(\\s*[^)\\s][^)]*\\)|${hash}\\s*={2,3}\\s*(?:"[^"]+"|'[^']+'))$`
  );
  return condition.split('&&').some((part) => holds.test(part.trim()));
}

/** How often an inline script changes the address as the page loads, and how often only once the visitor acts or comes with a #fragment */
export function addressChanges(script: string): { onLoad: string[]; later: number } {
  const onLoad: string[] = [];
  let later = 0;
  if (!script.includes('location')) return { onLoad, later };

  const code = codeOnly(script);
  const changes = [...code.matchAll(CHANGES_ADDRESS)].filter(({ index }) => !/\b(?:var|let|const)\s+$/.test(code.slice(Math.max(0, index - 12), index)));
  if (changes.length === 0) return { onLoad, later };

  const blocks = blocksOf(code, script);
  const innermost = (at: number): Block | null => {
    let found: Block | null = null;
    for (const block of blocks) if (block.start < at && at < block.end && (!found || block.start > found.start)) found = block;
    return found;
  };
  const running = new Map<string, boolean>();
  /** Whether a call of the function, or its name handed on (`setTimeout(go, 0)`), is code that runs as the page loads */
  const isCalled = (name: string): boolean => {
    const known = running.get(name);
    if (known !== undefined) return known;
    running.set(name, false);
    const uses = new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$&')}\\s*\\(|(?:setTimeout\\s*\\(|(?:load|DOMContentLoaded)["']\\s*,|\\bonload\\s*=)\\s*${name.replace(/\$/g, '\\$&')}(?![\\w$])`, 'g');
    // Event names are blanked in `code`, so a handed-on name is looked for in the script itself
    const called = [...code.matchAll(uses), ...script.matchAll(uses)].some(({ index, 0: text }) => {
      if (code[index] !== text[0] && !/^["'ld]/i.test(text)) return false;
      if (/\bfunction\s*\*?\s*$/.test(code.slice(Math.max(0, index - 12), index))) return false;
      // `go() {` defines the method, it does not call it
      if (/^[^()]*\)\s*\{/.test(code.slice(index + text.length, index + text.length + LOOK_BACK)) && text.endsWith('(')) return false;
      return runsOnLoad(innermost(index));
    });
    running.set(name, called);
    return called;
  };
  const runsOnLoad = (block: Block | null): boolean => {
    for (let at = block; at; at = at.parent) {
      if (at.mode === 'later') return false;
      if (at.mode !== null && typeof at.mode === 'object' && !isCalled(at.mode.name)) return false;
    }
    return true;
  };

  const fragments = [...code.matchAll(new RegExp(`([\\w$]+)\\s*=\\s*${HASH}\\s*(?:\\.\\s*(?:slice|substring|substr|replace|toLowerCase)\\([^()]*\\)\\s*)*(?=[;,\\n]|$)`, 'g'))].map((match) => match[1]);
  const forFragment = (at: number): boolean => {
    const conditions = [conditionBefore(code, script, at)];
    for (let block = innermost(at); block; block = block.parent) if (block.mode === null) conditions.push(conditionBefore(code, script, block.start));
    return conditions.some((condition) => condition !== undefined && needsFragment(condition, fragments));
  };

  for (const { index, 0: text } of changes) {
    if (runsOnLoad(innermost(index)) && !forFragment(index)) onLoad.push(text.replace(/\s+/g, ''));
    else later++;
  }
  return { onLoad, later };
}
