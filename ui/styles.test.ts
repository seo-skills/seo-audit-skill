/** Rules of the stylesheet a reader would miss and no component test sees */
import { readFileSync } from 'node:fs';
import postcss, { type AtRule, type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';

const rules: Rule[] = [];
for (const file of ['./styles/globals.css', './components/charts/charts.css', './components/report.css', './components/site-views/lists.css']) {
  postcss.parse(readFileSync(new URL(file, import.meta.url), 'utf8')).walkRules((rule) => void rules.push(rule));
}
const mediaOf = (rule: Rule): string => (rule.parent?.type === 'atrule' && (rule.parent as AtRule).name === 'media' ? (rule.parent as AtRule).params : '');
const has = (rule: Rule, selector: string) => rule.selectors.some((one) => one.replace(/\s+/g, ' ') === selector);
/** What a selector's rules come to, in their order: all of these have one specificity */
function styleOf(selector: string, media = ''): Record<string, string> {
  const style: Record<string, string> = {};
  for (const rule of rules) {
    if (!has(rule, selector) || (mediaOf(rule) !== '' && mediaOf(rule) !== media)) continue;
    rule.walkDecls(({ prop, value }) => {
      if (prop === 'border-radius') {
        const [a, b = a, c = a, d = b] = value.split(/\s+/);
        Object.assign(style, { 'border-top-left-radius': a, 'border-top-right-radius': b, 'border-bottom-right-radius': c, 'border-bottom-left-radius': d });
      } else style[prop] = value;
    });
  }
  return style;
}

describe('the line on the left of what is selected', () => {
  it.each([".tbl tr[aria-current='true'] > td:first-child", '.src-row.is-now > .src-cell', '.panel-tab[aria-current]::after'])('is there, in ink, and straight: %s', (selector) => {
    const style = styleOf(selector);
    expect(style['box-shadow']).toMatch(/^inset var\(--accent-line, 2px\) 0 var\(--color-text\)/);
    expect(style['border-top-left-radius']).toMatch(/^0(px)?$/);
    expect(style['border-bottom-left-radius']).toMatch(/^0(px)?$/);
  });
});

it('a scrollbar that comes and goes moves nothing: what scrolls down has its track always', () => {
  for (const selector of ['html', '.panel-rail', '.panel-content']) expect(styleOf(selector)['overflow-y'], selector).toBe('scroll');
});

it('the close button of the panel has a corner of its own on a phone', () => {
  const phone = '(max-width: 767px)';
  const button = styleOf('.panel-close', phone);
  expect(button).toMatchObject({ position: 'absolute', top: '10px', right: '12px' });
  // 32px of button and its 12px, less the 16px the header keeps, and a gap: for every line beside it, title and facts
  expect(Number.parseInt(styleOf('.panel-title', phone)['margin-right']!, 10)).toBeGreaterThanOrEqual(32 + 12 - 16 + 8);
});

it('an address that is not cut takes as many lines as it needs', () => {
  for (const selector of ['.url-text.is-whole', '.urls-whole .url-text']) expect(styleOf(selector)).toMatchObject({ 'white-space': 'normal', 'overflow-wrap': 'anywhere', overflow: 'visible' });
});

it('a pager is one line on the narrowest phone, with everything it has on a wide window', () => {
  expect(styleOf('.pager')).toMatchObject({ display: 'flex', 'white-space': 'nowrap', container: 'pager / inline-size' });
  expect(styleOf('.pager')).not.toHaveProperty('flex-wrap');
  const narrow = (selector: string) => {
    const style: Record<string, string> = {};
    for (const rule of rules) if (has(rule, selector) && rule.parent?.type === 'atrule' && (rule.parent as AtRule).params.startsWith('pager ')) rule.walkDecls(({ prop, value }) => void (style[prop] = value));
    return style;
  };
  const px = (value: string | undefined) => Number.parseInt(value!, 10);
  // The words are for who cannot see the arrows; nothing is taken out
  expect(narrow('.pager-word')).toMatchObject({ position: 'absolute', width: '1px' });
  expect(narrow('.pager-word')).not.toHaveProperty('display');
  // "99,901–100,000" over "of 120,000" at 12px mono, the field, "of 1,200", two buttons and what is between them
  const wide = 14 * 7.2 + px(narrow('.pager-field').width) + px(narrow('.pager-go').gap) + 8 * 7 + 2 * px(narrow('.pager > .btn').width) + 3 * px(styleOf('.pager').gap);
  expect(wide).toBeLessThanOrEqual(320 - 2 * 16 + 8);
});

/** What is only for a screen reader is placed by the nearest box with a position: without one here its place is the document's, which grows by all that the box had cut off */
it.each(['.table-sticky', '.table-boxed', '.panel-content'])('a box that scrolls holds what is only for a screen reader: %s', (selector) => {
  expect(styleOf(selector).position).toBe('relative');
});

// It is written first, so that it is read before its number, as the label says it
it.each(['.chart-column-name', '.strip-name'])('the name of a column is drawn under it: %s', (selector) => {
  expect(styleOf(selector).order).toBe('1');
});

it('a check named beside a folder is as high as a finger needs', () => {
  expect(Number.parseInt(styleOf('.folder-check')['min-height']!, 10)).toBeGreaterThanOrEqual(24);
});
