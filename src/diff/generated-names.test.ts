/**
 * Generated class names in the HTML diff. The two fixtures are one page of a
 * real site (styled-components 5.3.5) in two crawls a day apart, with 33 of its
 * 123 components and the elements that use them. Nobody edited its styles: every
 * name was given anew, twelve components moved in the sheet, and the title gained
 * " - ikas".
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { diffPages, type PageDiff } from './page-diff.js';

const read = (name: string) => readFileSync(new URL(`fixtures/styled-components-${name}.html`, import.meta.url), 'utf8');
const [before, after] = [read('before'), read('after')];
const html = (a: string, b: string, raw = false) => diffPages(a, b, { view: 'html', raw });
const rowsOf = (diff: PageDiff) => diff.hunks.flatMap((hunk) => hunk.rows).filter((row) => row.type !== 'same');
/** Changed rows as `before → after` */
const said = (diff: PageDiff) => rowsOf(diff).map((row) => `${row.before?.text ?? ''} → ${row.after?.text ?? ''}`);
const swap = (text: string, from: string, to: string) => {
  expect(text).toContain(from);
  return text.replace(from, to);
};

describe('a page whose styled-components names were all given anew', () => {
  const diff = html(before, after);

  it('has its title as change 1, and then only the components that moved in the sheet', () => {
    expect(said(diff)[0]).toBe('<title>Rabia Taskiran - ikas</title> → <title>Rabia Taskiran - ikas - ikas</title>');
    expect(diff.changes.map(({ type }) => type).sort()).toEqual(['added', 'changed', 'removed']);
    // The moved rules are the same ones, and no element is among the changes
    expect(diff.summary).toMatchObject({ changed: 1, added: diff.summary.removed });
    expect(said(diff).slice(1).filter((row) => row.includes('<'))).toEqual([]);
  });

  it('counts what it hides, in the style sheet and in the elements', () => {
    expect(Object.keys(diff.noise.kinds)).toEqual(['generated-name']);
    expect(diff.noise.hidden).toBeGreaterThan(100);
    const hidden = diffPages(before, after, { view: 'html', whole: true }).hunks[0]!.rows.filter((row) => row.noise).map((row) => row.before!.text);
    expect(hidden).toContain('.YyFfb{');
    expect(hidden).toContain('data-styled.g36[id="sc-ezWOiH"]{');
    expect(hidden).toContain('content:"YyFfb,');
    expect(hidden).toContain('<div class="sc-kbwiMl dsXlWX">Deutsch</div>');
  });

  it('shows all of it with raw', () => {
    const all = html(before, after, true);
    expect(all.noise.hidden).toBe(0);
    expect(all.changes.length).toBeGreaterThan(50);
    expect(JSON.stringify(rowsOf(all))).toContain('.lePuPG{');
    expect(JSON.stringify(rowsOf(all))).toContain('sc-epVeNg cilllm');
  });

  it('is the same page to a reader of its text', () => {
    for (const rich of [false, true]) expect(diffPages(before, after, { rich })).toMatchObject({ changed: false, noise: { hidden: 0 } });
  });

  it.each([
    ['value', 'padding:0px 6px;', 'padding:0px 9px;', ['padding:0px 6px; → padding:0px 9px;']],
    ['property', 'object-fit:contain;height:25px;width:25px;margin-left:0px;', 'object-fit:contain;height:25px;width:25px;margin-top:0px;', ['margin-left:0px;} → margin-top:0px;}']],
  ])('and one edited %s under a renamed class is that edit', (_, from, to, edits) => {
    // The moved components back in place, so that only the edit is left
    const [old, now] = [before, swap(before, from, to)].map((page, i) => (i === 0 ? page : renamed(page)));
    expect(said(html(old!, now!))).toEqual(edits);
  });
});

/** Every name of the page given anew, as a new build does */
function renamed(page: string): string {
  const names = new Map<string, string>();
  const fresh = (name: string) => {
    if (!names.has(name)) names.set(name, `w${names.size}Xy`);
    return names.get(name)!;
  };
  for (const [, id, made] of page.matchAll(/data-styled\.g\d+\[id="([^"]+)"\]\{content:"([^"]*)"/g)) {
    if (/^sc-[a-zA-Z]+$/.test(id!)) names.set(id!, `sc-${fresh(`${id}#`)}`);
    made!.split(',').filter(Boolean).forEach(fresh);
  }
  return page.replace(/[A-Za-z_][\w-]*/g, (word) => names.get(word) ?? word).replace(/data-styled\.g(\d+)/g, (_, n) => `data-styled.g${Number(n) + 6}`);
}

describe('styles', () => {
  type Rule = [id: string, name: string, css: string];
  const page = (rules: Rule[], body: string, first = 10) =>
    `<style data-styled="true" data-styled-version="5.3.11">${rules.map(([id, name, css], i) => `${css.replace(/&/g, `.${name}`)}/*!sc*/\ndata-styled.g${first + i}[id="${id}"]{content:"${name},"}/*!sc*/\n`).join('')}</style><body>${body}</body>`;
  const RED = '&{color:red;margin:0;}';
  const BLUE = '&{color:blue;padding:4px;}';
  const old = page([['sc-aaaaaa', 'hormb', RED], ['sc-jKDlA-D', 'vA-dyi', BLUE]], '<p class="sc-aaaaaa hormb">x</p><p class="sc-jKDlA-D vA-dyi">y</p>');

  it('are the same under names of any look', () => {
    const now = page([['sc-qqqqqq', 'pgwza', RED], ['sc-wwwwww', 'lkjhg', BLUE]], '<p class="sc-qqqqqq pgwza">x</p><p class="sc-wwwwww lkjhg">y</p>', 4);
    expect(html(old, now)).toMatchObject({ changed: false, noise: { kinds: { 'generated-name': 8 } } });
  });

  it('that swapped names are told apart', () => {
    const now = page([['sc-jKDlA-D', 'vA-dyi', RED], ['sc-aaaaaa', 'hormb', BLUE]], '<p class="sc-jKDlA-D vA-dyi">x</p><p class="sc-aaaaaa hormb">y</p>');
    expect(html(old, now).changed).toBe(false);
  });

  it('put on another element are a change of that element', () => {
    const now = page([['sc-qqqqqq', 'pgwza', RED], ['sc-wwwwww', 'lkjhg', BLUE]], '<p class="sc-qqqqqq lkjhg">x</p><p class="sc-wwwwww lkjhg">y</p>');
    expect(said(html(old, now))).toEqual(['<p class="sc-aaaaaa hormb">x</p> → <p class="sc-qqqqqq lkjhg">x</p>']);
  });

  it('written anew altogether are one rule, not every element that uses it', () => {
    const now = page([['sc-qqqqqq', 'pgwza', '&{display:grid;}'], ['sc-wwwwww', 'lkjhg', BLUE]], '<p class="sc-qqqqqq pgwza">x</p><p class="sc-wwwwww lkjhg">y</p>');
    const rows = said(html(old, now)).join('\n');
    expect(rows).toContain('display:grid;}');
    expect(rows).toContain('margin:0;}');
    expect(rows).not.toContain('<p');
  });

  it('that came or went are added and removed', () => {
    const more = page([['sc-qqqqqq', 'pgwza', RED], ['sc-eeeeee', 'nbvcx', '&{top:1px;}'], ['sc-wwwwww', 'lkjhg', BLUE]], '<p class="sc-qqqqqq pgwza">x</p><p class="sc-wwwwww lkjhg">y</p>');
    expect(html(old, more).summary).toMatchObject({ changed: 0, removed: 0 });
    expect(JSON.stringify(rowsOf(html(old, more)))).toContain('.nbvcx{');
    expect(html(more, old).summary).toMatchObject({ changed: 0, added: 0 });
    expect(JSON.stringify(rowsOf(html(more, old)))).toContain('.nbvcx{');
  });

  it('a person named keep their names, in the same sheet or beside it', () => {
    for (const wrap of [(css: string) => old.replace('<style data-styled="true" data-styled-version="5.3.11">', `$&${css}/*!sc*/\ndata-styled.g1[id="sc-global-a1"]{content:"sc-global-a11,"}/*!sc*/\n`), (css: string) => `${old}<style>${css}</style>`]) {
      const diff = html(wrap('.hero-title{color:#222}'), wrap('.hero-heading{color:#222}'));
      expect(diff.summary).toMatchObject({ changed: 1, added: 0, removed: 0 });
      expect(said(diff)[0]).toMatch(/hero-title.* → .*hero-heading/);
    }
    const named = (id: string) => page([[id, 'hormb', RED]], `<p class="${id} hormb">x</p>`);
    expect(html(named('hero-title'), named('hero-heading')).changed).toBe(true);
    expect(html(named('Hero__Title-sc-1a2b3c-0'), named('Hero__Heading-sc-1a2b3c-0')).changed).toBe(true);
  });

  it('are compared as before when a page does not say which names are its own', () => {
    const bare = '<p class="sc-bBrHrO lePuPG">x</p>';
    expect(html('<p class="sc-ezWOiH YyFfb">x</p>', bare).changed).toBe(false);
    expect(html(page([['sc-ezWOiH', 'YyFfb', RED]], '<p class="sc-ezWOiH YyFfb">x</p>'), bare).summary).toMatchObject({ changed: 0, added: 0 });
  });
});

/** Three pages of a demo shop whose edits are known: `/urun/7`, `/urun/8` and `/urun/10` */
describe('the acceptance shop', () => {
  const shop = (version: 1 | 2, background: string) => {
    const [a, b, idA, idB, gA, gB] = version === 1 ? ['YyFfb', 'jUqSxg', 'ezWOiH', 'bZkfAO', 'g36', 'g37'] : ['lePuPG', 'bnRIuE', 'bBrHrO', 'ivTmOn', 'g30', 'g31'];
    return `<style data-styled="true" data-styled-version="5.3.11">.${a}{position:relative;z-index:1;margin-bottom:0;}/*!sc*/\ndata-styled.${gA}[id="sc-${idA}"]{content:"${a},"}/*!sc*/\n.${b}{position:relative;background:${background};top:-100px;}/*!sc*/\ndata-styled.${gB}[id="sc-${idB}"]{content:"${b},"}/*!sc*/\n</style><div class="sc-${idA} ${a}"><div class="sc-${idB} ${b}"><h2>Lavanta</h2></div></div>`;
  };
  it('has no change where only the names differ', () => {
    expect(html(shop(1, '#ffffff'), shop(2, '#ffffff'))).toMatchObject({ changed: false, changes: [], noise: { hidden: 8 } });
  });
  it('has one where a colour was edited', () => {
    expect(said(html(shop(1, '#ffffff'), shop(2, '#ff0000')))).toEqual(['background:#ffffff; → background:#ff0000;']);
  });
  it('has one where a written class was renamed', () => {
    expect(said(html('<style>.kart-baslik{color:#222222}</style>', '<style>.urun-baslik{color:#222222}</style>'))).toHaveLength(1);
  });
});
