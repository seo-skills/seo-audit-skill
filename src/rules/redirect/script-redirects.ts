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

/** `slot.location.replace(/\s+/g, '_')`: a text called location. An address is replaced by one value, a text by two */
function replacesText(code: string, at: number, text: string): boolean {
  if (!/replace\s*\($/.test(text)) return false;
  let depth = 0;
  for (let i = at + text.length; i < code.length; i++) {
    if (/[([{]/.test(code[i])) depth++;
    else if (/[)\]}]/.test(code[i]) && depth-- === 0) return false;
    else if (code[i] === ',' && depth === 0) return !/^\s*\)/.test(code.slice(i + 1, i + LOOK_BACK));
  }
  return false;
}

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
  const listener = /(?:\baddEventListener|\battachEvent|\.\s*(?:on|one|bind|live|delegate))\s*\(\s*(?:["'`] *["'`]\s*,\s*|[\w$.]+\s*,\s*)*$/.exec(head);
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

/** The condition of the `if (...)` a piece of code ends with, as written; undefined when it ends with none */
function conditionBefore(code: string, script: string, at: number): string | undefined {
  // `location.replace(` is found without the `window.` in front of it
  const written = /(?:\b(?:window|document|self|top|parent)\s*\.\s*)?$/.exec(code.slice(Math.max(0, at - 20), at))![0];
  let end = at - written.length - 1;
  while (end >= 0 && /\s/.test(code[end])) end--;
  if (code[end] !== ')') return undefined;
  let depth = 0;
  for (let i = end; i >= 0; i--) {
    if (code[i] === ')') depth++;
    else if (code[i] === '(' && --depth === 0) return /\bif\s*$/.test(code.slice(Math.max(0, i - 12), i)) ? script.slice(i + 1, end) : undefined;
  }
  return undefined;
}

/** Whether an expression is true for the page as a crawler asks for it; undefined when the script does not say */
type Truth = boolean | undefined;

/** The parts of a condition joined by `operator` outside its brackets and strings */
function partsOf(condition: string, operator: '||' | '&&'): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let from = 0;
  for (let i = 0; i < condition.length; i++) {
    const c = condition[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (/["'`]/.test(c)) quote = c;
    else if (/[([{]/.test(c)) depth++;
    else if (/[)\]}]/.test(c)) depth--;
    else if (depth === 0 && condition.startsWith(operator, i)) {
      parts.push(condition.slice(from, i));
      from = i + 2;
      i++;
    }
  }
  return [...parts, condition.slice(from)].map((part) => part.trim());
}

/** Whether the bracket a text starts with closes at its end: `(a || b)`, not `(a) || (b)` */
function isBracketed(text: string): boolean {
  if (!text.startsWith('(') || !text.endsWith(')')) return false;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return i === text.length - 1;
  }
  return false;
}

const LOCATION = '(?:(?:window|document|self)\\s*\\.\\s*)?location';
const QUOTED = '(?:"([^"]*)"|\'([^\']*)\'|`([^`$]*)`)';
const FRAME = '(?:window\\s*\\.\\s*)?(?:self|top|parent|window)(?:\\s*\\.\\s*location(?:\\s*\\.\\s*href)?)?';
/** `self !== top`: the page is shown in a frame of another one */
const FRAME_CHECK = new RegExp(`^(${FRAME})\\s*([!=])={1,2}\\s*(${FRAME})$`);

/** A value kept from an earlier visit, by its fixed name: search engines and new visitors come without one */
const STORED = new RegExp(`^(?:window\\s*\\.\\s*)?(?:(?:localStorage|sessionStorage)\\s*\\.\\s*getItem|getCookie|readCookie|Cookies\\s*\\.\\s*get)\\(\\s*(${QUOTED})\\s*\\)$`);
const READS_STORED = /(?:(?:localStorage|sessionStorage)\s*\.\s*getItem|\bgetCookie|\breadCookie|\bCookies\s*\.\s*get)\(\s*([^()]*?)\s*\)/g;
/** The end of a function that found nothing */
const RETURNS_NOTHING = /\breturn\s+(?:null|false|undefined|""|'')\s*;?\s*$/;
const NOTHING = /^(?:null|false|undefined|""|'')?$/;
/** A value of its own that a function gives where nothing is stored: `return 'en'`, `|| 'en'` */
const HAS_DEFAULT = /(?:\breturn|\|\||\?\?|:)\s*(?:(["'`])(?!null\1)[^"'`]+\1|true\b|[1-9]|[{[])/;

/** Whether a function gives what it reads from storage, and nothing where there is none */
function givesOnlyStored(body: string): boolean {
  if (!RETURNS_NOTHING.test(body) || HAS_DEFAULT.test(body)) return false;
  return [...body.matchAll(/\breturn\b\s*([^;}\n]*)/g)].every(([, returned]) => {
    const value = returned.trim();
    if (NOTHING.test(value) || STORED.test(value)) return true;
    if (!/^[\w$]+$/.test(value)) return false;
    const sets = [...body.matchAll(new RegExp(`(?<![\\w$.])${value.replace(/\$/g, '\\$&')}\\s*=(?![=>])([^;]*)`, 'g'))];
    return sets.length === 1 && sets[0][1].search(READS_STORED) !== -1;
  });
}

/** Whether a user agent pattern asks for Internet Explorer and nothing else */
function isOldBrowserOnly(pattern: string): boolean {
  return !/\(\?!|\[\^/.test(pattern) && pattern.split('|').every((name) => /MSIE|Trident|Internet Explorer/i.test(name));
}

/** What a script says about itself and about the address it runs at, as far as reading it can tell */
class Reader {
  private readonly page: URL | undefined;
  /** Where the condition being read stands */
  private at = 0;

  constructor(
    private readonly script: string,
    private readonly code: string,
    pageUrl: string | undefined,
    /** The functions around a place, innermost first */
    private readonly functionsAt: (at: number) => Block[]
  ) {
    try {
      this.page = pageUrl === undefined ? undefined : new URL(pageUrl);
    } catch {
      this.page = undefined;
    }
  }

  /** The function whose own variable a name is at a place; undefined for one of the whole script */
  private declaredIn(word: string, at: number): Block | undefined {
    const declared = [...this.code.matchAll(new RegExp(`\\b(?:var|let|const)\\s+${word}(?![\\w$])`, 'g'))].map(({ index }) => this.functionsAt(index)[0]);
    return this.functionsAt(at).find((block) => declared.includes(block));
  }

  /** What a variable is set to, when the script sets it once, another function's variable of that name aside, and gives no function a parameter of its name, up to the end of the statement */
  private valueOf(name: string): string | undefined {
    const word = `(?<![\\w$.])${name.replace(/\$/g, '\\$&')}`;
    if (new RegExp(`(?:\\bfunction\\b[^(){}]*\\([^(){}]*${word}(?![\\w$])[^(){}]*\\)|\\([^(){}]*${word}(?![\\w$])[^(){}]*\\)\\s*(?:=>|\\{)|${word}\\s*=>)`).test(this.code.replace(/\b(?:if|while|for|switch|catch)\s*\([^(){}]*\)/g, ''))) return undefined;
    let sets = [...this.code.matchAll(new RegExp(`${word}\\s*[-+*/|&?]{0,2}=(?![=>])`, 'g'))];
    if (sets.length > 1) {
      const own = this.declaredIn(word, this.at);
      sets = sets.filter(({ index }) => this.declaredIn(word, index) === own);
    }
    if (sets.length !== 1) return undefined;
    const from = sets[0].index + sets[0][0].length;
    const length = this.code.slice(from).search(/[;\n]|,\s*[\w$]+\s*=(?![=>])/);
    return this.script.slice(from, length === -1 ? undefined : from + length).trim();
  }

  /** The text an expression stands for: a part of the page's address, or a variable set to nothing */
  private textOf(expression: string, isValue = false): string | undefined {
    const part = new RegExp(`^${LOCATION}(?:\\s*\\.\\s*(href|pathname|search))$`).exec(expression)?.[1] as 'href' | 'pathname' | 'search' | undefined;
    if (part) return this.page?.[part];
    if (isValue) return /^(?:""|''|``)$/.test(expression) ? '' : undefined;
    const value = /^[\w$]+$/.test(expression) ? this.valueOf(expression) : undefined;
    return value === undefined ? undefined : this.textOf(value, true);
  }

  /** The query parameters an expression reads: `new URLSearchParams(location.search)`, `url.searchParams` */
  private queryOf(expression: string): URLSearchParams | undefined {
    const isUrl = (text: string) => new RegExp(`^new\\s+URL\\(\\s*${LOCATION}(?:\\.href)?\\s*\\)$`).test(text);
    const read = (text: string): boolean => {
      if (new RegExp(`^new\\s+URLSearchParams\\(\\s*${LOCATION}\\.search\\s*\\)$`).test(text)) return true;
      const url = /^(.+)\.searchParams$/.exec(text)?.[1];
      return url !== undefined && (isUrl(url) || (/^[\w$]+$/.test(url) && isUrl(this.valueOf(url) ?? '')));
    };
    return read(expression) || (/^[\w$]+$/.test(expression) && read(this.valueOf(expression) ?? '')) ? this.page?.searchParams : undefined;
  }

  /** Whether an expression is the #fragment of the address, or what a table holds under it. A crawler asks for none */
  private isFragment(expression: string, steps = 0): boolean {
    // `a = b; b = a`: a script need not make sense
    if (steps > 5) return false;
    const text = expression.replace(/(?:\s*\.\s*(?:slice|substring|substr|replace|toLowerCase)\([^()]*\))+$/, '');
    if (new RegExp(`^${LOCATION}\\s*\\.\\s*hash$`).test(text)) return true;
    const key = /^[\w$.]+\[(.+)\]$/.exec(text)?.[1];
    if (key !== undefined) return this.isFragment(key, steps + 1);
    const value = /^[\w$]+$/.test(text) ? this.valueOf(text) : undefined;
    return value !== undefined && this.isFragment(value, steps + 1);
  }

  /** The body of a function the script defines under a name */
  private bodyOf(name: string, parameters: string): string | undefined {
    const word = name.replace(/\$/g, '\\$&');
    const at = new RegExp(`(?:\\bfunction\\s+${word}|(?<![\\w$.])${word}\\s*=\\s*(?:function\\b)?)\\s*\\(${parameters}\\)\\s*(?:=>\\s*)?\\{`).exec(this.code);
    if (!at) return undefined;
    const from = at.index + at[0].length;
    let depth = 1;
    let end = from;
    for (; end < this.code.length && depth > 0; end++) depth += this.code[end] === '{' ? 1 : this.code[end] === '}' ? -1 : 0;
    return this.script.slice(from, end - 1);
  }

  /** Whether the script stores a value under this name before the condition is read */
  private isStoredBefore(name: string): boolean {
    const word = name.replace(/^["'`]|["'`]$/g, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:setItem|setCookie|createCookie|writeCookie|Cookies\\s*\\.\\s*set)\\(\\s*["'\`]?${word}["'\`]?\\s*[,)]|document\\s*\\.\\s*cookie\\s*=\\s*["'\`]${word}=`).test(this.script.slice(0, this.at));
  }

  /** Whether an expression is a value a first visit has none of: a cookie, a stored value, the name of Internet Explorer */
  private isAbsent(expression: string, steps = 0): boolean {
    if (steps > 5) return false;
    const stored = STORED.exec(expression)?.[1];
    if (stored !== undefined) {
      const reader = /^(getCookie|readCookie)\b/.exec(expression)?.[1];
      const body = reader && this.bodyOf(reader, '[^()]*');
      return !this.isStoredBefore(stored) && !(body && HAS_DEFAULT.test(body));
    }
    const browser = /^(?:window\s*\.\s*)?navigator\s*\.\s*userAgent\s*\.\s*match\(\s*\/((?:\\.|[^\\/])+)\/[a-z]*\s*\)$/.exec(expression)?.[1];
    if (browser !== undefined) return isOldBrowserOnly(browser);
    const called = /^([\w$]+)\(\s*\)$/.exec(expression)?.[1];
    if (called !== undefined) {
      const body = this.bodyOf(called, '\\s*');
      if (body === undefined || !givesOnlyStored(body)) return false;
      const names = [...body.matchAll(READS_STORED)].map(([, name]) => name);
      return names.length > 0 && !names.some((name) => this.isStoredBefore(name));
    }
    const value = /^[\w$]+$/.test(expression) ? this.valueOf(expression) : undefined;
    return value !== undefined && this.isAbsent(value, steps + 1);
  }

  /** Whether the condition that stands at a place holds */
  truthAt(condition: string, at: number): Truth {
    this.at = at;
    return this.truthOf(condition);
  }

  private truthOf(condition: string): Truth {
    const text = condition.trim();
    const either = partsOf(text, '||');
    if (either.length > 1) {
      const truths = either.map((part) => this.truthOf(part));
      return truths.includes(true) ? true : truths.every((truth) => truth === false) ? false : undefined;
    }
    const both = partsOf(text, '&&');
    if (both.length > 1) {
      const truths = both.map((part) => this.truthOf(part));
      return truths.includes(false) ? false : truths.every((truth) => truth === true) ? true : undefined;
    }
    if (isBracketed(text)) return this.truthOf(text.slice(1, -1));
    if (/^!(?!=)/.test(text)) {
      const truth = this.truthOf(text.slice(1));
      return truth === undefined ? undefined : !truth;
    }
    return this.factOf(text);
  }

  private factOf(text: string): Truth {
    if (this.isAbsent(text)) return false;
    const frame = FRAME_CHECK.exec(text);
    if (frame) return frame[1].replace(/\s/g, '') === frame[3].replace(/\s/g, '') ? undefined : frame[2] === '=';

    // `old.includes(location.hash)`, `hash === '#team'`, `hash.length > 1`: none holds without a fragment
    const looked = /^[\w$.]+\.(?:includes|has)\(\s*([^()]+?)\s*\)$/.exec(text)?.[1];
    if (looked !== undefined && this.isFragment(looked)) return false;
    const subject = /^(.+?)(?:(?:\s*\.\s*length(?:\s*>\s*\d+)?|\s*\.\s*(?:startsWith|includes|match)\(\s*[^)\s][^)]*\)|\s*={2,3}\s*(?:"[^"]+"|'[^']+'|`[^`]+`))?)$/.exec(text)?.[1];
    if (subject !== undefined && this.isFragment(subject)) return false;

    const parameter = new RegExp(`^(.+?)\\.(?:has|get)\\(\\s*${QUOTED}\\s*\\)$`).exec(text);
    const query = parameter && this.queryOf(parameter[1]);
    if (query) return /\.has\([^()]*\)$/.test(text) ? query.has(parameter[2] ?? parameter[3] ?? parameter[4]) : Boolean(query.get(parameter[2] ?? parameter[3] ?? parameter[4]));

    const compared = new RegExp(`^(.+?)\\s*([!=])={1,2}\\s*${QUOTED}$`).exec(text);
    if (compared) {
      const value = this.textOf(compared[1]);
      return value === undefined ? undefined : (value === (compared[3] ?? compared[4] ?? compared[5])) === (compared[2] === '=');
    }
    const called = new RegExp(`^(.+?)\\.(includes|startsWith|endsWith|indexOf)\\(\\s*${QUOTED}\\s*\\)(.*)$`).exec(text);
    if (called) {
      const value = this.textOf(called[1]);
      const wanted = called[3] ?? called[4] ?? called[5];
      if (value === undefined) return undefined;
      if (called[2] !== 'indexOf') return called[6] === '' ? value[called[2] as 'includes' | 'startsWith' | 'endsWith'](wanted) : undefined;
      if (/^\s*(?:>\s*-1|!={1,2}\s*-1|>=\s*0)$/.test(called[6])) return value.includes(wanted);
      return /^\s*(?:={2,3}\s*-1|<\s*0)$/.test(called[6]) ? !value.includes(wanted) : undefined;
    }
    const value = this.textOf(text.replace(/\s*\.\s*length(?:\s*>\s*0)?$/, ''));
    return value === undefined ? undefined : value !== '';
  }
}

/** `frame.onload = function () {`, `form.addEventListener("load", () => {`: a function that a load calls */
const LOAD_LISTENER =
  /(?:\bonload\s*=|\.\s*(?:addEventListener|on)\s*\(\s*["'`]load["'`]\s*,)\s*(?:async\s*)?(?:function\b[^(]*\([^()]*\)|\([^()]*\)\s*=>|[\w$]+\s*=>)\s*$/;

/** Whether a condition waits for a later load than the first: `loads++; if (loads === 2)`, as a form in a frame is sent */
function waitsForSecondLoad(condition: string, listener: string): boolean {
  const [, name, sign, count] = /^\s*([\w$]+)\s*(={2,3}|>=?)\s*(\d+)\s*$/.exec(condition) ?? [];
  if (!name || Number(count) + (sign === '>' ? 1 : 0) < 2) return false;
  const counter = name.replace(/\$/g, '\\$&');
  return new RegExp(`(?<![\\w$.])${counter}\\s*(?:\\+\\+|\\+=\\s*1\\b)|\\+\\+\\s*${counter}(?![\\w$])`).test(listener);
}

/**
 * How often an inline script changes the address as the page loads, and how
 * often only once the visitor acts, comes with a #fragment, or is on another
 * address than `pageUrl`: one script may serve every page and ask which it is on.
 * An address changed only for a returning visitor or for Internet Explorer is
 * among the later ones: a first visit, which a crawler's always is, stays.
 */
export function addressChanges(script: string, pageUrl?: string): { onLoad: string[]; later: number } {
  const onLoad: string[] = [];
  let later = 0;
  if (!script.includes('location')) return { onLoad, later };

  const code = codeOnly(script);
  const changes = [...code.matchAll(CHANGES_ADDRESS)].filter(({ index, 0: text }) => !/\b(?:var|let|const)\s+$/.test(code.slice(Math.max(0, index - 12), index)) && !replacesText(code, index, text));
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
    const uses = new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$&')}\\s*\\(|(?:setTimeout\\s*\\(|(?:load|DOMContentLoaded)["'\`]\\s*,|\\bonload\\s*=)\\s*${name.replace(/\$/g, '\\$&')}(?![\\w$])`, 'g');
    // Event names are blanked in `code`, so a handed-on name is looked for in the script itself
    const called = [...code.matchAll(uses), ...script.matchAll(uses)].some(({ index, 0: text }) => {
      if (code[index] !== text[0] && !/^["'ld]/i.test(text)) return false;
      if (/\bfunction\s*\*?\s*$/.test(code.slice(Math.max(0, index - 12), index))) return false;
      // `go() {` defines the method, it does not call it
      if (/^[^()]*\)\s*\{/.test(code.slice(index + text.length, index + text.length + LOOK_BACK)) && text.endsWith('(')) return false;
      return runsOnLoad(innermost(index)) && !isSkipped(index);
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

  const functionsAt = (at: number): Block[] => {
    const around: Block[] = [];
    for (let block = innermost(at); block; block = block.parent) if (block.mode !== null) around.push(block);
    return around;
  };
  const reader = new Reader(script, code, pageUrl, functionsAt);
  /** Every `if (...) return` of the script whose condition holds here, and the block it leaves */
  const leaves = [...code.matchAll(/\breturn\b/g)].flatMap(({ index }) => {
    let at = index;
    let block = innermost(index);
    // `if (x) { return; }`: the block of the condition is left with it
    if (block && block.mode === null && code.slice(block.start + 1, index).trim() === '') {
      at = block.start;
      block = block.parent;
    }
    const condition = conditionBefore(code, script, at);
    return condition !== undefined && reader.truthAt(condition, at) === true ? [{ at: index, block }] : [];
  });
  /** Whether what stands at `at` is not run on this page: a condition around it does not hold, or the function was left before */
  function isSkipped(at: number): boolean {
    const conditions = [conditionBefore(code, script, at)];
    for (let block = innermost(at); block; block = block.parent) {
      if (block.mode === null) conditions.push(conditionBefore(code, script, block.start));
      else if (LOAD_LISTENER.test(script.slice(Math.max(0, block.start - LOOK_BACK), block.start))) {
        const listener = code.slice(block.start, block.end);
        if (conditions.some((condition) => condition !== undefined && waitsForSecondLoad(condition, listener))) return true;
      }
      if (leaves.some((left) => left.block === block && left.at < at)) return true;
    }
    return conditions.some((condition) => condition !== undefined && reader.truthAt(condition, at) === false);
  }

  for (const { index, 0: text } of changes) {
    if (runsOnLoad(innermost(index)) && !isSkipped(index)) onLoad.push(text.replace(/\s+/g, ''));
    else later++;
  }
  return { onLoad, later };
}
