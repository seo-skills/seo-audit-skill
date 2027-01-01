import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext } from '../../../types.js';
import { oncePerDocument } from '../../../pages/page-document.js';
import { instantRefreshTarget } from '../../../pages/refresh-pages.js';
import { parseHtml } from '../../../pages/parse-html.js';
import { isBareShell, isFilledRoot, shellSigns } from '../../../pages/script-shell.js';
import { countWords, extractMainContent, inMainContent, writtenText } from './text-extractor.js';

/** A refresh this quick is a redirect: nobody reads the page */
const AT_ONCE_SECONDS = 1;

/**
 * Where a page sends its reader at once with `<meta http-equiv="refresh">`, or
 * null. Static hosts write `<title>Redirecting</title>` pages for moved
 * addresses; their text, headings and landmarks are nobody's content.
 */
export function forwardsTo(context: AuditContext): string | null {
  return instantRefreshTarget(context, AT_ONCE_SECONDS) ?? emptyPageTarget(context);
}

const LEAVES = /\blocation\.(?:assign|replace)\(|\blocation(?:\.href)?\s*=(?!=)/;

/**
 * Where an empty page sends its reader: a script changes the address, and a
 * refresh in `<noscript>` names the same way for browsers without scripts.
 */
function emptyPageTarget({ $, headers, url, finalUrl, baseUrl }: AuditContext): string | null {
  const body = $('body').get(0);
  if (!body || writtenText($, body).trim() !== '' || $('body').find('img, picture, svg, video, canvas, iframe, [id]').length > 0) return null;
  if (!$('script:not([src])').toArray().some((script) => LEAVES.test($(script).text()))) return null;
  const withoutScripts = $('noscript').toArray().map((el) => $(el).html() ?? '').find((html) => /http-equiv=["']?refresh/i.test(html));
  if (withoutScripts === undefined) return null;
  return instantRefreshTarget({ $: parseHtml(withoutScripts), headers, url, finalUrl, baseUrl }, AT_ONCE_SECONDS) ?? null;
}

/** A script that puts text into the page */
const WRITES = /document\.write|\.innerHTML|\.insertAdjacentHTML|\.textContent\s*=|\.innerText\s*=|\.(?:append|appendChild|prepend|html|text)\(/;
const STRING = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
/** Strings this long are sentences, not names, addresses or class lists */
const SENTENCE_WORDS = 8;
/** Text this short is what is left of a page when a script writes the rest */
export const LITTLE_TEXT = 100;

/** Words of the sentences in one script's strings; markup and code are not sentences */
function sentencesIn(code: string): number {
  let total = 0;
  for (const [quoted] of code.matchAll(STRING)) {
    if (/[<>{};=]/.test(quoted)) continue;
    const words = quoted.slice(1, -1).split(/\s+/).filter((word) => /\p{L}/u.test(word)).length;
    if (words >= SENTENCE_WORDS) total += words;
  }
  return total;
}

/** The attributes by which Vue, Alpine and Angular write a text into an element: `v-html="'<p>Our history</p>'"` */
const WRITTEN_BY = ['v-html', 'v-text', 'x-html', 'x-text', 'ng-bind-html'];

/** Words in the strings of those attributes */
function wordsInAttributes($: CheerioAPI): number {
  let total = 0;
  for (const el of $(WRITTEN_BY.map((name) => `[${name}]`).join(', ')).toArray()) {
    for (const name of WRITTEN_BY) {
      for (const [quoted] of ((el as Element).attribs[name] ?? '').matchAll(STRING)) total += countWords(quoted.slice(1, -1).replace(/<[^>]*>/g, ' '));
    }
  }
  return total;
}

/** An empty box named for the framework that draws in it: `<div id="stats-react-container"></div>` */
const FRAMEWORK = /(?:^|[-_])(?:react|vue|svelte|angular)(?:$|[-_])/i;
const DRAWS_NOTHING_YET = '[id*="react" i], [id*="vue" i], [id*="svelte" i], [id*="angular" i]';
/** What a page may hold in place of text */
const MEDIA = 'img, picture, svg, video, audio, iframe, embed, object, canvas, form, input';

/** What an element says to a reader: a note for language models under `hidden` is nothing */
function withoutHidden($: CheerioAPI, el: Element): string {
  const copy = $(el).clone();
  copy.find('[hidden], [aria-hidden="true"]').remove();
  return writtenText($, copy.get(0)!);
}

/** Whether the box for the page's content is there and empty, for a script to fill */
function hasEmptyMain($: CheerioAPI): boolean {
  const main = $('main, [role="main"]');
  return main.length === 1 && countWords(withoutHidden($, main.get(0)!)) === 0 && main.find(MEDIA).length === 0;
}

/** Places for a small thing, whatever is drawn there: a like button, a share count, one field */
const SMALL_PLACE = 'p, li, button, a, label, figure, form, table';
/** What the server says of a page it did not find: the browser draws an error page there, which is short too */
const NOT_FOUND = /^NEXT_(?:HTTP_ERROR_FALLBACK|NOT_FOUND)/;

/**
 * Whether React left a part of the main content to the browser. It writes
 * `<!--$!-->` where the server could not draw a part, or was told not to. What
 * belongs there is not in the HTML, so a list of articles reads as its heading
 * alone. Outside `<main>` it is as often a banner or a message box, of which a
 * short page is no longer.
 */
function leavesMainToBrowser($: CheerioAPI): boolean {
  return $('main, [role="main"]')
    .find('*')
    .addBack()
    .contents()
    .toArray()
    .some((node) => {
      if (node.type !== 'comment' || node.data !== '$!') return false;
      const { next } = node;
      const reason = next?.type === 'tag' && next.name === 'template' ? (next.attribs['data-dgst'] ?? '') : '';
      return !NOT_FOUND.test(reason) && inMainContent($, node) && $(node).closest(SMALL_PLACE).length === 0;
    });
}

/** A template a script in the page fills with data: Kendo, Handlebars, Mustache. `text/template` is left out: every WooCommerce page carries some */
const CLIENT_TEMPLATE = 'script[type*="kendo-t" i], script[type*="handlebars" i], script[type*="mustache" i], script[type*="x-tmpl" i], script[type="text/ng-template" i]';

/**
 * Whether the page's text is in a script that writes it, not in the HTML: a
 * list of quotes in `var data = [...]` and a loop that appends them. Without a
 * render, such a page reads as empty to the audit and full to a visitor. A list
 * filled from a template is the same: its HTML holds the filter above it. So is
 * an application's empty `<div id="root"></div>` in the content, with a skip link
 * or a line beside it or none: its script is in a file of its own, and nothing
 * here says what it draws. An empty `<main>`, an empty box named for React or Vue
 * and a part of `<main>` that React left to the browser say as much.
 */
export const textIsInScript = oncePerDocument(($: CheerioAPI): boolean => {
  const own = countWords(extractMainContent($));
  if (own >= LITTLE_TEXT) return false;
  if ($(CLIENT_TEMPLATE).length > 0) return true;
  const { emptyRoot, runsScripts } = shellSigns($);
  if (emptyRoot !== null && runsScripts && inMainContent($, $(emptyRoot).get(0)!) && (own === 0 || !isFilledRoot($, emptyRoot))) return true;
  if (wordsInAttributes($) > Math.max(own, 50)) return true;
  if (runsScripts) {
    if (hasEmptyMain($) || leavesMainToBrowser($)) return true;
    if ($(DRAWS_NOTHING_YET).toArray().some((el) => FRAMEWORK.test(el.attribs['id']!) && $(el).children().length === 0 && $(el).text().trim() === '' && inMainContent($, el))) return true;
  }
  return $('body script:not([src])')
    .toArray()
    .some((script) => {
      const type = ($(script).attr('type') ?? '').trim().toLowerCase();
      if (type && type !== 'module' && !/javascript$/.test(type)) return false;
      const code = $(script).text();
      return WRITES.test(code) && sentencesIn(code) > Math.max(own, 50);
    });
});

/** Whether nothing of the page's body is in the HTML ({@link isBareShell}) and a script is there to write it; without one the page is empty */
export const awaitsScript = (context: AuditContext): boolean => isBareShell(context) && shellSigns(context.$).runsScripts;

/**
 * Whether what the page says is not known, because a script writes it and no
 * browser rendered it. The rules that count words or read the structure ask here.
 */
export function isUnread(context: AuditContext, $: CheerioAPI = context.$): boolean {
  return !context.rendered$ && (textIsInScript($) || awaitsScript(context));
}
