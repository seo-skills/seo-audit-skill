/**
 * Whether the HTML a server sent is a page, or the shell a script fills.
 *
 * One reading for every rule that asks: `js-ssr-check` reports the shell, and a
 * rule that counts what a page holds (links, words) cannot answer for one that
 * no browser rendered.
 */
import type { CheerioAPI } from 'cheerio';
import { isTag } from 'domhandler';
import type { AuditContext } from '../types.js';
import { counted } from '../rules/count.js';
import { bodyText } from '../rules/content/utils/visible-text.js';
import { shownText } from '../rules/a11y/visible-text.js';
import { refreshTarget } from '../rules/js/utils/refresh-page.js';
import { framedHost, hasOwnText, isAddOnHost, opensDocument, picturesSeen, webAddress } from './shown-parts.js';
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
  /** Whether a framework root holds text of its own: the server drew the page, whatever its <noscript> says */
  hasFilledRoot: boolean;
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
    hasFilledRoot: emptyRoot === null && CSR_ROOT_SELECTORS.some((selector) => $(selector).toArray().filter(isTag).some((el) => shownText($, el).trim().length >= THIN_TEXT)),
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
  const { bodyTextLength, emptyRoot, hasFilledRoot, noscriptMessage, runsScripts } = shellSigns(context.$);
  if (bodyTextLength < ENOUGH_TEXT && (emptyRoot !== null || (noscriptMessage !== null && !hasFilledRoot))) return true;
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

/** The file an application is built into, as its bundler names it (`main.4f2a.js`, `runtime.js`, `index-DLR2uDEy.js`), or the library that draws it */
const BUNDLE_FILE = /^(?:react-dom|vue|angular|main|app|index|runtime|bundle|client|entry|polyfills|webpack|turbopack|vendors?|chunk|framework)(?:[.~_-][\w.~-]*)?\.m?js$/i;
/** The folder a framework serves its files from */
const BUNDLE_FOLDER = /\/(?:_next\/static|_nuxt|_app\/immutable)\//;
/** What a framework's own inline scripts hold of the page they are to draw */
const FRAMEWORK_DATA = /\b(?:__next_f|__NEXT_DATA__|__NUXT__|__remixContext|__sveltekit_\w+|webpackJsonp|webpackChunk\w*)\b/;

/** Whether the page loads the script an application is built into, not only what counts visits, shows a banner or opens a chat */
function loadsApplication(context: AuditContext): boolean {
  return context.$('script').toArray().some((el) => {
    if (!isRunnableType(el.attribs['type'])) return el.attribs['id'] === '__NEXT_DATA__';
    if (el.attribs['src'] === undefined) return FRAMEWORK_DATA.test(context.$(el).text());
    const address = webAddress(context, el.attribs['src']);
    if (!address || isAddOnHost(address.hostname)) return false;
    return BUNDLE_FOLDER.test(address.pathname) || BUNDLE_FILE.test(address.pathname.split('/').pop()!);
  });
}

/** Whether an application's root, short of text, was filled by the server all the same: with a main region, a field to search in or a picture */
export const isFilledRoot = ($: CheerioAPI, root: string): boolean => $(root).find(`main, [role="main"], ${FORM_FIELDS}`).length > 0 || picturesSeen($, root) > 0;

/**
 * Whether something says that a script writes this page: the empty root of an
 * application, or a body that shows nothing beside a request for JavaScript or
 * an application's own script. A page that is a picture, a map of links or a
 * frame shows what it has, and an empty one with a visit counter stays empty.
 */
export function isWrittenByApplication(context: AuditContext): boolean {
  const { emptyRoot, noscriptMessage } = shellSigns(context.$);
  if (emptyRoot !== null && !isFilledRoot(context.$, emptyRoot)) return true;
  if (noscriptMessage === null && !loadsApplication(context)) return false;
  return !hasOwnText(context) && picturesSeen(context.$) === 0 && framedHost(context) === null;
}

const HEADINGS_AND_MAIN = 'h1, h2, h3, h4, h5, h6, main, [role="main"]';

/**
 * Whether nothing of the page's body is there to judge: an unrendered shell
 * without a heading or a link of the site's own, which an application writes.
 */
export function isBareShell(context: AuditContext): boolean {
  return context.$(HEADINGS_AND_MAIN).length === 0 && isUnrenderedScriptShell(context) && !hasOwnLink(context) && isWrittenByApplication(context);
}

/**
 * What a page without a heading shows in place of text, for the advice to name
 * it, or null: a page with text, or a rendered one, is advised as any other.
 */
export function shownInsteadOfText(context: AuditContext): string | null {
  if (context.rendered$ || context.$(HEADINGS_AND_MAIN).length > 0 || context.$(FORM_FIELDS).length > 0 || hasOwnText(context)) return null;
  const host = framedHost(context);
  if (host !== null) return `what it shows is in an iframe from https://${host}. Add a heading and a text about it`;
  const pictures = picturesSeen(context.$);
  if (pictures > 0) return `what it shows is ${counted(pictures, 'picture')}. Add a heading, and write what they say as text`;
  if (context.$('body a[href]').length > 0) return null;
  if (opensDocument(context.$)) return 'what it shows is a document that a script opens. Put its text in the HTML, or a plain link to the document';
  return 'its body has no text, heading, picture or frame in the HTML. Put the content there, or remove the page';
}
