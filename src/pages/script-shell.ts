/**
 * Whether the HTML a server sent is a page, or the shell a script fills.
 *
 * One reading for every rule that asks: `js-ssr-check` reports the shell, and a
 * rule that counts what a page holds (links, words) cannot answer for one that
 * no browser rendered.
 */
import type { CheerioAPI } from 'cheerio';
import type { AuditContext } from '../types.js';
import { bodyText } from '../rules/content/utils/visible-text.js';
import { refreshTarget } from '../rules/js/utils/refresh-page.js';

/** Common root element selectors used by client-side rendering frameworks */
const CSR_ROOT_SELECTORS = ['#root', '#app', '#__next', '#__nuxt', '#__svelte'];

/** Patterns in <noscript> content that indicate JS-only rendering */
const NOSCRIPT_JS_PATTERNS = [
  /enable\s+javascript/i,
  /javascript\s+is\s+required/i,
  /you\s+need\s+to\s+enable\s+javascript/i,
  /this\s+app\s+requires\s+javascript/i,
  /please\s+enable\s+javascript/i,
  /javascript\s+must\s+be\s+enabled/i,
  /requires\s+javascript/i,
];

/** Below this many characters of text the HTML shows little of a page */
export const THIN_TEXT = 200;
/** Above this many the page has content of its own */
export const ENOUGH_TEXT = 500;

/** Script types the browser runs; JSON-LD and templates add nothing to the page */
const RUNNABLE_TYPE = /^(?:|module|(?:text|application)\/(?:x-)?(?:java|ecma)script)$/i;

/** What the served HTML shows of client-side rendering */
export interface ShellSigns {
  /** Characters of visible text in the body */
  bodyTextLength: number;
  /** The first framework root that holds next to nothing, or null */
  emptyRoot: string | null;
  /** What a <noscript> says when it asks for JavaScript, or null */
  noscriptMessage: string | null;
  /** Whether the page has a script the browser runs */
  runsScripts: boolean;
}

export function shellSigns($: CheerioAPI): ShellSigns {
  const emptyRoot =
    CSR_ROOT_SELECTORS.find((selector) => {
      const el = $(selector);
      // "Empty" is very little text and few children
      return el.length > 0 && el.text().trim().length < 50 && el.children().length <= 2;
    }) ?? null;
  const noscriptMessage =
    $('noscript')
      .toArray()
      .map((el) => $(el).text().trim())
      .find((text) => NOSCRIPT_JS_PATTERNS.some((pattern) => pattern.test(text)))
      ?.slice(0, 200) ?? null;
  return {
    bodyTextLength: bodyText($).length,
    emptyRoot,
    noscriptMessage,
    runsScripts: $('script').toArray().some((el) => RUNNABLE_TYPE.test((el.attribs['type'] ?? '').split(';')[0].trim())),
  };
}

/**
 * Whether the page was not rendered and its HTML is a shell a script fills, so
 * that what is missing from it may be on the page: an empty framework root or a
 * "JavaScript is required" note with little text, or next to no text and
 * scripts that could add some. These are the pages `js-ssr-check` reports or
 * leaves for a render. A page that only sends the browser on is none.
 */
export function isUnrenderedScriptShell(context: AuditContext): boolean {
  if (context.rendered$) return false;
  const { bodyTextLength, emptyRoot, noscriptMessage, runsScripts } = shellSigns(context.$);
  if (bodyTextLength < ENOUGH_TEXT && (emptyRoot !== null || noscriptMessage !== null)) return true;
  return bodyTextLength < THIN_TEXT && runsScripts && !refreshTarget(context);
}
