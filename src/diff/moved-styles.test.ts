/** Generated styles that a build wrote at another place in the sheet: noise, unless their order decides how the page looks */
import { describe, expect, it } from 'vitest';
import { diffPages, type PageDiff } from './page-diff.js';

const html = (before: string, after: string, raw = false) => diffPages(before, after, { view: 'html', raw });
/** Lines the reader sees coloured */
const coloured = ({ summary }: PageDiff) => summary.changed + summary.added + summary.removed;

type Component = [name: string, css: string];
const styled = (components: Component[], body: string) =>
  `<style data-styled="" data-styled-version="5.3.5">${components.map(([name, css], i) => `${css.replace(/&/g, `.${name}`)}/*!sc*/\ndata-styled.g${i + 1}[id="sc-${name}Id"]{content:"${name},"}/*!sc*/\n`).join('')}</style>${body}`;
const CARD: Component = ['aBcDe', '&{color:red;padding:4px;}'];
const TITLE: Component = ['fGhIj', '&{font-size:20px;margin:0;}/*!sc*/\n&:hover{margin:1px;}'];
const LINK: Component = ['kLmNo', '&{color:blue;}/*!sc*/\n@media only screen and (max-width:768px){&{color:navy;}}'];
const FOOT: Component = ['pQrSt', '&{display:grid;gap:8px;}'];
const apart = '<p class="aBcDe">a</p><p class="fGhIj">b</p><p class="kLmNo">c</p><p class="pQrSt">d</p>';

describe('a styled-components block at another place in the sheet', () => {
  const [before, after] = [styled([CARD, TITLE, LINK, FOOT], apart), styled([LINK, CARD, TITLE, FOOT], apart)];

  it('is counted as a moved style, and shown with raw', () => {
    const diff = html(before, after);
    expect(coloured(diff)).toBe(0);
    // The two rules of LINK and its marker, a line for each brace and declaration
    expect(diff.noise.kinds['moved-style']).toBeGreaterThan(5);
    expect(diff.noise.differences).toBe(Object.values(diff.noise.kinds).reduce((sum, n) => sum + n, 0));
    const raw = html(before, after, true);
    expect(raw.noise.hidden).toBe(0);
    expect(JSON.stringify(raw.hunks)).toContain('color:navy;');
    expect(coloured(raw)).toBeGreaterThan(10);
  });

  it('keeps each side whole, with its own line numbers', () => {
    const rows = diffPages(before, after, { view: 'html', whole: true }).hunks[0]!.rows;
    const alone = (page: string) => diffPages(page, page, { view: 'html', whole: true }).hunks[0]!.rows.map((row) => row.after!.text).join('');
    expect(rows.reduce((n, row) => n + row.before!.text.length, 0)).toBe(alone(before).length);
    expect(rows.map((row) => row.after!.text).join('')).toBe(alone(after));
    const moved = rows.find((row) => row.before?.text === 'color:navy;}}')!;
    expect(moved).toMatchObject({ type: 'same', noise: true });
    expect(moved.before!.line).toBeGreaterThan(moved.after!.line);
  });

  it('and edited there shows the edit alone', () => {
    const diff = html(before, styled([['kLmNo', LINK[1].replace('navy', 'teal')], CARD, TITLE, FOOT], apart));
    expect(diff.summary).toMatchObject({ changed: 1, added: 0, removed: 0 });
    expect(JSON.stringify(diff.hunks)).toContain('teal');
  });

  it('does not hide one that came or went beside it', () => {
    const more = html(before, styled([LINK, CARD, ['uVwXy', '&{top:3px;}'], TITLE, FOOT], apart));
    expect(more.summary).toMatchObject({ changed: 0, removed: 0 });
    expect(more.summary.added).toBeGreaterThan(3);
    const less = html(before, styled([LINK, CARD, FOOT], apart));
    expect(less.summary).toMatchObject({ changed: 0, added: 0 });
    expect(less.summary.removed).toBeGreaterThan(5);
  });
});

describe('a moved block whose order decides how the page looks stays a change', () => {
  const swapped = (one: Component, other: Component, body: string) => coloured(html(styled([one, FOOT, other], body), styled([other, FOOT, one], body)));

  it('when an element has both classes, and they set one property', () => {
    expect(swapped(CARD, LINK, '<p class="aBcDe kLmNo">x</p>')).toBeGreaterThan(3);
    // Not when they set different ones, the same value, or are on different elements
    expect(swapped(CARD, TITLE, '<p class="aBcDe fGhIj">x</p>')).toBe(0);
    expect(swapped(CARD, ['kLmNo', '&{color:red;}'], '<p class="aBcDe kLmNo">x</p>')).toBe(0);
    expect(swapped(CARD, LINK, '<p class="aBcDe">x</p><p class="kLmNo">x</p>')).toBe(0);
  });

  it('when one sets a part of what the other sets', () => {
    const both = '<p class="aBcDe kLmNo">x</p>';
    for (const [one, other] of [['margin:0', 'margin-top:2px'], ['font:12px Inter', 'line-height:2'], ['inset:0', 'top:4px'], ['border-width:1px', 'border-top:0']]) {
      expect([one, swapped(['aBcDe', `&{${one};}`], ['kLmNo', `&{${other};}`], both) > 0]).toEqual([one, true]);
    }
  });

  it('when both style an element inside them, and one is in the other', () => {
    const [outer, inner]: Component[] = [['aBcDe', '& a{color:red;}'], ['kLmNo', '& a:hover{color:blue;}']];
    expect(swapped(outer!, inner!, '<div class="aBcDe"><br><ul class="kLmNo"><li><a href="/">x</a></ul></div>')).toBeGreaterThan(3);
    expect(swapped(outer!, inner!, '<div class="aBcDe"><a href="/">x</a></div><div class="kLmNo"><a href="/">x</a></div>')).toBe(0);
  });
});

describe('Emotion', () => {
  const [ONE, TWO, THREE] = [['1q2w3e', 'color:red;padding:4px;margin:0 auto 12px;'], ['9o8i7u', 'display:flex;gap:8px;align-items:center;'], ['5t6y7u', 'font-size:20px;line-height:28px;']] as const;
  const sheet = (rules: ReadonlyArray<readonly [string, string]>, extra = '') =>
    `<style data-emotion="css ${rules.map(([hash]) => hash).join(' ')}">${extra}${rules.map(([hash, css]) => `.css-${hash}{${css}}@media (min-width:600px){.css-${hash}{${css}}}`).join('')}</style><p class="css-1q2w3e">a</p><p class="css-9o8i7u">b</p>`;

  it('names its blocks in `data-emotion`, and one that moved is noise', () => {
    const diff = html(sheet([ONE, TWO, THREE]), sheet([THREE, ONE, TWO]));
    expect(coloured(diff)).toBe(0);
    expect(diff.noise.kinds['moved-style']).toBeGreaterThan(3);
    const edited = html(sheet([ONE, TWO, THREE]), sheet([ONE, TWO, ['5t6y7u', 'font-size:22px;line-height:28px;']]));
    expect(coloured(edited)).toBe(2);
  });

  it('keeps a written rule in its sheet where it is', () => {
    const diff = html(sheet([ONE, TWO], '.hero{color:red;}.foot{color:red;}'), sheet([ONE, TWO], '.foot{color:red;}.hero{color:red;}'));
    expect(coloured(diff)).toBeGreaterThan(0);
  });
});

it('leaves a written style that moved a change, in a sheet and as a sheet', () => {
  const rule = (name: string) => `.${name}{color:#222222;margin:0 auto 12px;padding:4px 8px;font-size:16px;}\n`;
  const [hero, foot, card] = [rule('hero-title'), rule('foot-note').replace('16px', '12px'), rule('card').replace('16px', '14px')];
  expect(coloured(html(`<style>${hero}${foot}${card}</style>`, `<style>${foot}${card}${hero}</style>`))).toBeGreaterThan(5);
  expect(coloured(html(`<style>${hero}</style><p>x</p><style>${foot}</style>`, `<style>${foot}</style><p>x</p><style>${hero}</style>`))).toBeGreaterThan(1);
});
