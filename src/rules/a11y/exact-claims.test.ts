/** Findings whose claim was false of the page, each beside the same mistake where it is true */
import { describe, expect, it } from 'vitest';
import type { AuditRule } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { ariaHiddenFocusableRule } from './aria-hidden-focusable.js';
import { ariaValidRule } from './aria-valid.js';
import { colorContrastRule } from './color-contrast.js';
import { labelNameMismatchRule } from './label-name-mismatch.js';
import { presentationRoleConflictRule } from './presentation-role-conflict.js';
import { skipLinkRule } from './skip-link.js';
import { svgImgAltRule } from './svg-img-alt.js';

const status = async (rule: AuditRule, html: string) => (await rule.run(createTestContext(`<html><body>${html}</body></html>`))).status;

describe('a11y-aria-hidden-focusable', () => {
  it.each(['data-a11y-dialog-hide', 'data-micromodal-close', 'data-bs-dismiss="modal"'])('leaves a window closed with %s to a render', async (close) => {
    expect(await status(ariaHiddenFocusableRule, `<div aria-hidden="true"><button ${close}>Close</button></div>`)).toBe('not-measured');
  });
  it('fails without a close control', async () => {
    expect(await status(ariaHiddenFocusableRule, '<div aria-hidden="true"><button>Buy</button></div>')).toBe('fail');
  });
});

describe('a11y-skip-link', () => {
  const nav = '<nav><a href="/a">A</a><a href="/b">B</a></nav>';
  const site = (header: string) => `<a href="#title">Skip to content</a><header>${header}</header><main><p>Text of the page.</p></main>`;
  it('accepts the title in the header, past the menu', async () => {
    expect(await status(skipLinkRule, site(`${nav}<h1 id="title">About</h1>`))).toBe('pass');
  });
  it('refuses a title before the menu, and a logo after it', async () => {
    expect(await status(skipLinkRule, site(`<h1 id="title">About</h1>${nav}`))).toBe('warn');
    expect(await status(skipLinkRule, site(`${nav}<div id="title">Logo</div>`))).toBe('warn');
  });
});

describe('a11y-label-name-mismatch', () => {
  it('reads a counter of its own as no part of the label', async () => {
    expect(await status(labelNameMismatchRule, '<a href="/cart" aria-label="Cart"><span>0</span> Cart</a>')).toBe('pass');
    expect(await status(labelNameMismatchRule, '<a href="/cart" aria-label="Cart"><span>99+</span><b>Cart</b></a>')).toBe('pass');
  });
  it('reports a number that is the label, or another name', async () => {
    expect(await status(labelNameMismatchRule, '<a href="/cart" aria-label="Cart">2 seats</a>')).toBe('warn');
    expect(await status(labelNameMismatchRule, '<a href="/cart" aria-label="Open the basket"><span>2</span> Cart</a>')).toBe('warn');
    expect(await status(labelNameMismatchRule, '<button aria-label="Cart"><span>2</span></button>')).toBe('warn');
  });
});

describe('a11y-color-contrast', () => {
  const block = (classes: string) => `<div class="${classes}" style="background-image:url(/a.png)">Read this</div>`;
  it("reads WordPress's background colour class as a fallback", async () => {
    expect(await status(colorContrastRule, block('has-dark-background-color has-background'))).toBe('not-measured');
  });
  it('reports a block that only has a background', async () => {
    expect(await status(colorContrastRule, block('has-background'))).toBe('warn');
    expect(await status(colorContrastRule, block('hero'))).toBe('warn');
  });
});

describe('a11y-svg-img-alt', () => {
  it('asks no name of a drawing in a hidden box', async () => {
    expect(await status(svgImgAltRule, '<span aria-hidden="true"><svg role="img"></svg></span>')).toBe('pass');
    expect(await status(svgImgAltRule, '<span><svg role="img"></svg></span>')).toBe('fail');
  });
});

describe('a11y-aria-valid', () => {
  it('knows the WAI-ARIA 1.3 roles axe-core accepts', async () => {
    expect(await status(ariaValidRule, '<b role="mark">a</b><div role="comment">b</div><div role="suggestion">c</div>')).toBe('pass');
    expect(await status(ariaValidRule, '<b role="marker">a</b>')).toBe('fail');
  });
});

describe('a11y-presentation-role-conflict', () => {
  it('knows what takes focus with no tabindex', async () => {
    for (const html of ['<button role="none">Buy</button>', '<a href="/a" role="presentation">A</a>', '<select role="none"></select>']) {
      expect(await status(presentationRoleConflictRule, html)).toBe('warn');
    }
    const once = await presentationRoleConflictRule.run(createTestContext('<button role="none" tabindex="0">Buy</button>'));
    expect(once.details?.conflicts).toHaveLength(1);
  });
  it('is silent on what takes none', async () => {
    expect(await status(presentationRoleConflictRule, '<li role="none"></li><a role="none">A</a><button role="none" disabled>B</button><input type="hidden" role="none">')).toBe('pass');
  });
});
