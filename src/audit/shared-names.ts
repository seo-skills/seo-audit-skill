/** Names a script writes on many elements alike, which tell nobody which is which */
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { visibleText } from '../rules/a11y/visible-text.js';
import { isOnlyGeneric, wordsOf } from '../rules/images/alt-quality.js';

/** What a script writes on a link to say how it opens, which is not where it leads: "(link is external)", "Opens in a new window" */
const HOW_IT_OPENS =
  /^[^\p{L}]*(?:(?:external link|(?:the |this )?link is external|(?:(?:the |this )?link )?opens? in (?:a )?new (?:browser )?(?:window|tab)|(?:bağlantı )?yeni (?:sekmede|pencerede) açılır|öffnet (?:sich )?in (?:einem )?neuen (?:fenster|tab))[^\p{L}]*)+$/iu;

/** What an image can be of: its file, the page, or the card, link or figure it is in */
const pictured = ($: CheerioAPI, el: Element): string =>
  [el.attribs['src'], $('title').first().text(), $('h1').first().text(), $(el).closest('a, figure, li, article').text()].join(' ');

/**
 * What has a name to be told from others of its kind, and what each is about.
 * A button is none: "Add to cart" under every product says what it does.
 */
const KINDS: ReadonlyArray<{ selector: string; names: readonly string[]; about: ($: CheerioAPI, el: Element) => string; saysNothing?: (name: string) => boolean }> = [
  { selector: 'a[href]', names: ['aria-label', 'title'], about: (_, el) => el.attribs['href']!, saysNothing: (name) => HOW_IT_OPENS.test(name) },
  { selector: 'img[src]', names: ['alt', 'aria-label', 'title'], about: pictured, saysNothing: (name) => isOnlyGeneric(wordsOf(name.toLowerCase())) },
  { selector: 'table', names: ['aria-label', 'title'], about: ($, el) => $(el).text() },
  { selector: 'nav, [role="navigation"]', names: ['aria-label', 'title'], about: ($, el) => $(el).text() },
];

const longWordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];

/**
 * The names a script gave to several elements about different things: "(link is
 * external)" on four links, "Data table" on every table. One that says a word of
 * what its element is about is a name, and so is one the served HTML has. What
 * only says how a link opens, or "image", names nothing on a single element either.
 */
export function sharedNames(served$: CheerioAPI, rendered$: CheerioAPI): Array<{ el: Element; attribute: string }> {
  return KINDS.flatMap(({ selector, names, about, saysNothing }) =>
    names.flatMap((attribute) => {
      const byName = new Map<string, Element[]>();
      for (const el of rendered$(selector).toArray() as Element[]) {
        const name = visibleText(el.attribs[attribute]);
        if (!name) continue;
        const same = byName.get(name);
        if (same) same.push(el);
        else byName.set(name, [el]);
      }
      const repeated = [...byName].filter(([name, elements]) => elements.length > 1 || saysNothing?.(name));
      if (repeated.length === 0) return [];
      const written = new Set((served$(selector).toArray() as Element[]).map((el) => visibleText(el.attribs[attribute])));
      return repeated.flatMap(([name, elements]) => {
        if (written.has(name)) return [];
        if (saysNothing?.(name)) return elements.map((el) => ({ el, attribute }));
        const subjects = elements.map((el) => about(rendered$, el));
        if (new Set(subjects).size === 1) return [];
        const words = longWordsOf(name);
        return elements.filter((_, i) => !words.some((word) => subjects[i]!.toLowerCase().includes(word))).map((el) => ({ el, attribute }));
      });
    })
  );
}
