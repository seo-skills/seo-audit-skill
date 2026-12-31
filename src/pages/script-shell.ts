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
import { hasOwnLink } from './site-links.js';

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

/** Whether the browser runs a script with this `type`, or only keeps its text as data */
export const isRunnableType = (type: string | undefined): boolean => RUNNABLE_TYPE.test((type ?? '').split(';')[0].trim());

/** What a visitor fills in */
const FORM_FIELDS = 'textarea, select, input:not([type="hidden"])';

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
    runsScripts: $('script').toArray().some((el) => isRunnableType(el.attribs['type'])),
  };
}

/**
 * Whether the page was not rendered and its HTML is a shell a script fills, so
 * that what is missing from it may be on the page: an empty framework root or a
 * "JavaScript is required" note with little text, or next to no text and
 * scripts that could add some. A page that only sends the browser on is none,
 * and neither is a short form: a server that writes a field for the visitor
 * wrote the page, and a tool or a sign-in has few words.
 */
export function isUnrenderedScriptShell(context: AuditContext): boolean {
  if (context.rendered$) return false;
  const { bodyTextLength, emptyRoot, noscriptMessage, runsScripts } = shellSigns(context.$);
  if (bodyTextLength < ENOUGH_TEXT && (emptyRoot !== null || noscriptMessage !== null)) return true;
  if (context.$(FORM_FIELDS).length > 0) return false;
  return bodyTextLength < THIN_TEXT && runsScripts && !refreshTarget(context);
}

/**
 * The rules that call something missing from the body, which a script may add.
 * The rules about its links, words and images say so themselves; what the head
 * lacks, search engines and share previews read in the HTML as it is served.
 */
export const NOT_KNOWN_OF_SHELL: ReadonlySet<string> = new Set([
  'a11y-landmark-regions',
  'a11y-main-landmark',
  'content-heading-hierarchy',
  'core-h1-present',
  'social-profiles',
]);

/**
 * Whether nothing of the page's body is there to judge: an unrendered shell
 * without a heading or a link of the site's own.
 */
export function isBareShell(context: AuditContext): boolean {
  return context.$('h1, h2, h3, h4, h5, h6, main, [role="main"]').length === 0 && isUnrenderedScriptShell(context) && !hasOwnLink(context);
}
