import type { AuditContext } from '../../types.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { agree, counted } from '../count.js';

/**
 * `document.write(` / `document.writeln(`, allowing whitespace around the dot.
 * The group must be `(?:ln)?` — `writeln?` would require "writel" and so miss
 * every plain `document.write` call.
 */
const DOCUMENT_WRITE_PATTERN = /document\s*\.\s*write(?:ln)?\s*\(/g;
const DOCUMENT_WRITE = new RegExp(DOCUMENT_WRITE_PATTERN.source);

/** The types a browser runs: none, `module`, or a JavaScript one. Any other is data, or for a script to read */
const RUNS = /^\s*(?:module|(?:text|application)\/(?:x-)?(?:java|ecma|j|live)script[\d.]*)?\s*(?:;.*)?$/i;

/**
 * Strings, which stay whole, and comments. A `//` counts at the start of a
 * line alone: further in, it can be part of an address or a pattern.
 */
const STRING_OR_COMMENT = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`|\/\*[\s\S]*?\*\/|^[ \t]*\/\/.*/gm;
const withoutComments = (code: string): string => code.replace(STRING_OR_COMMENT, (part) => (/^\s*\//.test(part) ? ' ' : part));

/**
 * What stands before a call that runs only when a global is missing:
 * `window.jQuery ||`, `if (!window.jQuery)`, `typeof jQuery == 'undefined' &&`.
 */
const ONLY_WITHOUT_GLOBAL = (() => {
  const global = String.raw`(?:window|self)\.[\w$.]+`;
  const missing = String.raw`(?:!\s*${global}|typeof\s+[\w$.]+\s*={2,3}\s*["']undefined["'])`;
  return new RegExp(String.raw`(?:^|[;{}(,\n])\s*(?:${global}\s*\|\||${missing}\s*&&|if\s*\(\s*${missing}\s*\)\s*\{?)\s*$`);
})();

/**
 * ASP.NET's own fallback for the scripts it loads from a CDN: a test of their
 * globals, then the same file from the site, whose name says nothing:
 * `(window.Sys && Sys.Observer)||document.write('<script src="/ScriptResource.axd?…">')`.
 */
const ASPNET_GUARD = /\(\s*window\.[\w$.]+(?:\s*&&\s*[\w$.]+)*\s*\)\s*\|\|\s*$/;
const ASPNET_FILE = /\/(?:Script|Web)Resource\.axd(?:\?|$)/i;
const ASPNET_LIBRARY = /^(?:microsoft(?:ajax|mvc)|webforms|webuivalidation|menustandards|treeview|gridview|detailsview|focus|webparts)/;

/**
 * Whether a call runs only after the page has loaded: a function opens the
 * finished document anew just before it, as a payment form does with the page
 * its bank answers with.
 */
function writesNewDocument(before: string): boolean {
  if (!/document\s*\.\s*open\s*\([^()]*\)\s*[;,]\s*$/.test(before)) return false;
  return (before.match(/\{/g)?.length ?? 0) > (before.match(/\}/g)?.length ?? 0);
}

/** The file of a `<script src>` the call writes, its markup plain or escaped */
const WRITES_SCRIPT = /^\s*(?:unescape\s*\(\s*)?["'`]\s*(?:<|%3C|\\x3C)script\b[^>]*?\ssrc\s*=\s*\\?["']?([^"'\\\s>]+)/i;

/** Markup that makes the parser fetch a file before it goes on, plain or escaped */
const LOADS_FILE = /(?:<|%3C|\\x3C|\\u003C)\s*(?:script\b[^>]*?\bsrc\s*=|(?:link|iframe)\b)/i;
/** A script, whether it has a file or its code in place */
const SCRIPT = /(?:<|%3C|\\x3C|\\u003C)\s*script\b/i;
/** Text whose content cannot be read here: escaped, encoded, or put together by code */
const ENCODED = /unescape|decodeURI|atob|fromCharCode|%[0-9a-f]{2}|\\x[0-9a-f]{2}|\\u[0-9a-f]{4}/i;
/** A part of a date: `new Date().getFullYear()`, `today.getMonth()` */
const DATE_PART = /(?:new\s+Date\s*\(\s*\)|[\w$]+)\s*\.\s*(?:get(?:UTC)?(?:FullYear|Month|Date|Day)|to(?:Locale)?(?:Date|Time)String)\s*\([^()]*\)/g;
const NAME = /[\p{L}_$][\w$]*/u;

type Written = 'text' | 'file' | 'unknown';

/** What a call writes: a file the browser has to fetch, a few words (the year in a footer), or what cannot be told */
function writtenBy(call: string, source: string): Written {
  let depth = 1;
  let end = 0;
  // To the bracket that closes the call, brackets within strings left out
  const bare = call.replace(STRING_OR_COMMENT, (part) => part.replace(/[()]/g, ' '));
  while (end < bare.length && depth > 0) {
    if (bare[end] === '(') depth++;
    else if (bare[end] === ')') depth--;
    end++;
  }
  // `'<scr' + 'ipt'` hides the tag from the HTML parser, not from this
  const argument = call.slice(0, end).replace(/(["'`])\s*\+\s*\1/g, '');
  if (LOADS_FILE.test(argument)) return 'file';
  // A variable may hold anything; where this script gives it its markup, that tells
  const code = argument.replace(STRING_OR_COMMENT, (part) => (part[0] === '`' ? [...part.matchAll(/\$\{([^}]*)\}/g)].map(([, inner]) => `+${inner}`).join('') : ''));
  const names = code.replace(DATE_PART, '').match(new RegExp(NAME, 'gu')) ?? [];
  if (names.some((name) => givenMarkup(name, source))) return 'file';
  return depth === 0 && names.length === 0 && !ENCODED.test(argument) && !SCRIPT.test(argument) ? 'text' : 'unknown';
}

/** Whether a script sets a variable to markup that loads a file: `var tag = '<script src="…">'` */
const givenMarkup = (name: string, source: string): boolean =>
  [...source.matchAll(/(?<![\w$.])([\w$]+)\s*\+?=(?!=)([^;\n]*)/g)].some(([, set, value]) => set === name && LOADS_FILE.test(value.replace(/(["'`])\s*\+\s*\1/g, '')));

/** What to say of several: the one that costs most */
const heaviest = (all: readonly Written[]): Written => (['file', 'unknown', 'text'] as const).find((one) => all.includes(one)) ?? 'unknown';

const COST: Record<Written, string> = {
  file: 'What it writes makes the browser fetch a file before it reads on, which delays the first paint.',
  text: 'It writes a few words or tags in place, which costs little; put them in the HTML, or set them with a script after the page has loaded.',
  unknown: 'It holds the parser while it writes, for long where that is a script to fetch.',
};

/** The library a script file holds, without its version: `jquery` for `/libs/jquery-1.8.2.min.js` */
const libraryOf = (src: string): string =>
  (src.split(/[?#]/)[0].split('/').pop() ?? '').toLowerCase().replace(/(?:[.-]min)?\.js$/, '').replace(/[-._@]v?\d+(?:\.\d+)*$/, '').replace(/[.-]min$/, '');

/** Whether the parser waits for the script, so that the next inline one finds what it defines */
const isWaitedFor = (script: { attribs: Record<string, string> }): boolean =>
  !('async' in script.attribs) && !('defer' in script.attribs) && script.attribs['type']?.trim().toLowerCase() !== 'module';

/**
 * Rule: Detect document.write() in inline scripts
 *
 * `document.write` executed during parsing forces the browser to stop, run the
 * injected content, and resume — which is why it delays first paint badly on
 * slow connections. Chrome already intervenes and refuses to honour it for
 * cross-origin scripts on 2G.
 *
 * One known use does not run: the local copy of a library, written only when
 * the one from a CDN, the script just before, did not define its global. Such
 * a call is counted apart, unless the render saw the first copy fail. A guard
 * alone does not do: `window.twttr || document.write(…)` with no script before
 * it that could have set `twttr` runs on every load.
 */
export const documentWriteRule = defineRule({
  id: 'js-document-write',
  name: 'No document.write()',
  description: 'Checks that inline scripts do not use document.write()',
  category: 'js',
  weight: 7,
  run: (context: AuditContext) => {
    const { $, url } = context;

    const occurrences: { snippet: string; count: number; writes: Written }[] = [];
    const fallbacks: string[] = [];
    /** The libraries that scripts further up load, and that arrived as far as is known */
    const loaded = new Set<string>();
    const failed = new Set(context.renderDiagnostics?.failedRequests.map((request) => request.url));
    const base = baseUrlOf(context);

    $('script').each((_, el) => {
      const src = $(el).attr('src')?.trim();
      if (src !== undefined) {
        if (isWaitedFor(el) && !(URL.canParse(src, base) && failed.has(new URL(src, base).href))) loaded.add(libraryOf(src));
        return;
      }
      if (!RUNS.test($(el).attr('type') ?? '') || !DOCUMENT_WRITE.test($(el).text())) return;
      const source = withoutComments($(el).text());

      const running = [...source.matchAll(DOCUMENT_WRITE_PATTERN)].filter((call) => {
        if (writesNewDocument(source.slice(0, call.index))) return false;
        const file = source.slice(call.index + call[0].length).match(WRITES_SCRIPT)?.[1];
        const isAspNetFallback = file && ASPNET_FILE.test(file) && [...loaded].some((name) => ASPNET_LIBRARY.test(name)) && ASPNET_GUARD.test(source.slice(Math.max(0, call.index - 300), call.index));
        if (isAspNetFallback) {
          fallbacks.push(file);
          return false;
        }
        const library = file && libraryOf(file);
        if (!library || !loaded.has(library) || !ONLY_WITHOUT_GLOBAL.test(source.slice(Math.max(0, call.index - 300), call.index))) return true;
        fallbacks.push(file);
        return false;
      });
      if (running.length === 0) return;

      // Show the call in context so the location is findable in the source.
      const { index } = running[0];
      occurrences.push({
        snippet: source.slice(Math.max(0, index - 20), index + 60).replace(/\s+/g, ' ').trim(),
        count: running.length,
        writes: heaviest(running.map((call) => writtenBy(source.slice(call.index + call[0].length), source))),
      });
    });

    const total = occurrences.reduce((sum, o) => sum + o.count, 0);
    const details = { url, occurrences, total, ...(fallbacks.length > 0 && { fallbacks }) };
    const fallbackNote = `${counted(fallbacks.length, 'document.write() call')} ${agree(fallbacks.length, 'loads', 'load')} a second copy of a library, only when the first does not arrive`;

    if (total > 0) {
      return warn(
        'js-document-write',
        `${counted(total, 'document.write() call')} found in ${counted(occurrences.length, 'inline script')}. ${COST[heaviest(occurrences.map(({ writes }) => writes))]}${fallbacks.length > 0 ? ` Not counted: ${fallbackNote}.` : ''}`,
        details
      );
    }

    return pass(
      'js-document-write',
      fallbacks.length > 0 ? `No document.write() call runs as the page loads: ${fallbackNote}` : 'No document.write() calls in inline scripts',
      details
    );
  },
});
