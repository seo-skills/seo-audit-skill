import type { CheerioAPI } from 'cheerio';
import type { AuditContext } from '../../../types.js';
import { oncePerDocument } from '../../../pages/page-document.js';
import { instantRefreshTarget } from '../../../pages/refresh-pages.js';
import { shellSigns } from '../../../pages/script-shell.js';
import { countWords, extractMainContent } from './text-extractor.js';

/** A refresh this quick is a redirect: nobody reads the page */
const AT_ONCE_SECONDS = 1;

/**
 * Where a page sends its reader at once with `<meta http-equiv="refresh">`, or
 * null. Static hosts write `<title>Redirecting</title>` pages for moved
 * addresses; their text, headings and landmarks are nobody's content.
 */
export function forwardsTo(context: AuditContext): string | null {
  return instantRefreshTarget(context, AT_ONCE_SECONDS) ?? null;
}

/** A script that puts text into the page */
const WRITES = /document\.write|\.innerHTML|\.insertAdjacentHTML|\.textContent\s*=|\.innerText\s*=|\.(?:append|appendChild|prepend|html|text)\(/;
const STRING = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
/** Strings this long are sentences, not names, addresses or class lists */
const SENTENCE_WORDS = 8;
/** Text this short is what is left of a page when a script writes the rest */
const LITTLE_TEXT = 100;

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

/** A template a script in the page fills with data: Kendo, Handlebars, Mustache. `text/template` is left out: every WooCommerce page carries some */
const CLIENT_TEMPLATE = 'script[type*="kendo-t" i], script[type*="handlebars" i], script[type*="mustache" i], script[type*="x-tmpl" i], script[type="text/ng-template" i]';

/**
 * Whether the page's text is in a script that writes it, not in the HTML: a
 * list of quotes in `var data = [...]` and a loop that appends them. Without a
 * render, such a page reads as empty to the audit and full to a visitor. A list
 * filled from a template is the same: its HTML holds the filter above it. So is
 * an application's `<div id="root"></div>` on a page without a word: its script
 * is in a file of its own, and nothing here says what it draws.
 */
export const textIsInScript = oncePerDocument(($: CheerioAPI): boolean => {
  const own = countWords(extractMainContent($));
  if (own >= LITTLE_TEXT) return false;
  if ($(CLIENT_TEMPLATE).length > 0) return true;
  if (own === 0) {
    const { emptyRoot, runsScripts } = shellSigns($);
    if (emptyRoot !== null && runsScripts) return true;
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
