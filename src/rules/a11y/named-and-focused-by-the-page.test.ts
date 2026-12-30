import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { ariaLabelsRule } from './aria-labels.js';
import { focusVisibleRule } from './focus-visible.js';

describe('a link whose text an inline script writes', () => {
  const page = (script: string) => createTestContext(`<html><body><a href="#" class="chosen-lang"></a><ul><li class="on">TR</li></ul><script>${script}</script></body></html>`);

  it('is not called nameless from the source alone', async () => {
    const result = await ariaLabelsRule.run(page('function pick(e) { e.preventDefault(); }\ndocument.querySelector(".chosen-lang").innerHTML = document.querySelector("li.on").textContent;'));
    expect(result).toMatchObject({ status: 'not-measured' });
  });

  it.each([
    ['a function writes it when called', 'function pick() { document.querySelector(".chosen-lang").textContent = name; }'],
    ['the script writes an icon', `document.querySelector(".chosen-lang").innerHTML = '<i class="flag"></i>';`],
    ['the script writes another element', 'document.querySelector(".other").textContent = name;'],
    ['the script only reads it', 'if (document.querySelector(".chosen-lang").textContent == name) go();'],
  ])('is nameless where %s', async (_, script) => {
    expect((await ariaLabelsRule.run(page(script))).status).toBe('warn');
  });
});

describe('a focus ring drawn on the box around a field', () => {
  const page = (css: string, body: string) => createTestContext(`<html><head><style>${css}</style></head><body>${body}</body></html>`);
  const removed = '.field, .go { outline: none; }';
  const search = '<form class="search"><input class="field" name="q"><button class="go">Go</button></form>';

  it('shows where the focus is', async () => {
    expect((await focusVisibleRule.run(page(`${removed} .search:focus-within { border-color: #d53128; }`, search))).status).toBe('pass');
  });

  it.each([
    ['draws nothing', '.search:focus-within { color: red; }', search],
    ['is around several fields', '.search:focus-within { border-color: red; }', '<form class="search"><input class="field" name="a"><input class="field" name="b"></form>'],
    ['is around another field', '.other:focus-within { border-color: red; }', `${search}<div class="other"><input name="x"></div>`],
  ])('does not when it %s', async (_, css, body) => {
    expect((await focusVisibleRule.run(page(`${removed} ${css}`, body))).status).toBe('warn');
  });
});
