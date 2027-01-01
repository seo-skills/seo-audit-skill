import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditRule } from '../../types.js';
import { h1PresentRule } from '../core/h1-present.js';
import { autocompleteRule } from './autocomplete.js';
import { colorContrastRule } from './color-contrast.js';
import { emptyHeadingRule } from './empty-heading.js';
import { iframeTitleRule } from './iframe-title.js';

const run = async (rule: AuditRule, body: string) => rule.run(createTestContext(`<html><body>${body}</body></html>`));

describe('a11y-iframe-title', () => {
  it.each(['<iframe name="answer"></iframe>', '<iframe name="answer" src=""></iframe>', '<form><iframe src="about:blank"></iframe></form>', '<iframe id="answer" name="answer" width="0" height="0"></iframe>'])('leaves out a frame without an address in a hidden box: %s', async (frame) => {
    for (const box of ['<div style="display: none">', '<div style="DISPLAY:none"><p>', '<div hidden>']) {
      expect(await run(iframeTitleRule, `${box}${frame}</div>`), box).toMatchObject({ status: 'pass', details: { hiddenFrames: 1 } });
    }
  });

  it.each(['allow="autoplay; fullscreen"', 'allowfullscreen', 'name="player" width="100%" height="100%"', 'id="player"', 'data-consent-src="https://video.test/1"', 'src="about:blank" data-later-src="/video"'])('asks one in a closed window that a script fills as it opens: %s', async (attributes) => {
    expect((await run(iframeTitleRule, `<div style="display:none"><iframe ${attributes}></iframe></div>`)).status).toBe('fail');
  });

  it('still asks one with an address in a closed window, and one without an address in view', async () => {
    for (const source of ['src="/map"', 'data-src="/video"', 'srcdoc="<p>Hi</p>"']) expect((await run(iframeTitleRule, `<div style="display:none"><iframe ${source}></iframe></div>`)).status, source).toBe('fail');
    expect((await run(iframeTitleRule, '<div><iframe name="answer"></iframe></div>')).status).toBe('fail');
  });
});

describe('a heading whose text a script writes', () => {
  it.each(['data-wp-text="state.week"', 'data-bind-html="title"', 'data-bind="css: a, text: title"', 'x-text="title"', 'data-i18n="home.title"', 'shop-lang="Stores_Nearest"', 'data-translate="stores.nearest"'])('%s is not called empty', async (attribute) => {
    expect(await run(emptyHeadingRule, `<h1>Calendar</h1><h2 ${attribute}></h2>`)).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
    expect(await run(h1PresentRule, `<h1><span ${attribute}></span></h1>`)).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
  });

  it.each(['data-animate="fade-in"', 'data-bind="css: active"', 'tabindex="-1"', 'data-wp-class="is-open"', 'data-bind="visible: open, css: a"', 'data-lang="tr_TR"', 'data-lang="js"'])('%s says nothing of it', async (attribute) => {
    expect((await run(emptyHeadingRule, `<h1>Calendar</h1><h2 ${attribute}></h2>`)).status).toBe('fail');
    expect((await run(h1PresentRule, `<h1 ${attribute}></h1>`)).status).toBe('fail');
  });
});

describe('a11y-color-contrast reads the declaration that holds', () => {
  it.each([
    'background-color: #e4e4e0; color: white; padding: 1em; color: black;',
    'color: black !important; background: #fff; color: #eee',
    'background: white; color: #ddd; background-color: #111',
    'color: lightgray; color: #222',
  ])('%s is fine', async (style) => {
    expect((await run(colorContrastRule, `<div style="${style}">Your best lamp</div>`)).status).toBe('not-measured');
  });

  it.each(['background-color: #50a8f0; background-color: color(display-p3 0.35 0.65 0.92); color: #ffffff; color: color(display-p3 1 1 1)', 'color: black; background: #fff; color: #eee', 'color: #eee !important; background: #fff; color: black', 'background: #111; color: #ddd; background-color: white', 'color: #ccc !important; background: #fff'])('%s is faint', async (style) => {
    expect((await run(colorContrastRule, `<div style="${style}">Your best lamp</div>`)).status).toBe('warn');
  });
});

describe('a11y-color-contrast and a control that is switched off', () => {
  const FAINT = 'color: #9ca3af !important; background-color: #f3f4f6';
  it.each([`<span style="${FAINT}; cursor: not-allowed">Previous</span>`, `<button disabled style="${FAINT}">Send</button>`, `<a aria-disabled="true"><b style="${FAINT}">Next</b></a>`])('%s needs no contrast', async (body) => {
    expect((await run(colorContrastRule, body)).status).toBe('not-measured');
  });

  it('asks it of one in use', async () => {
    expect((await run(colorContrastRule, `<button style="${FAINT}; cursor: pointer">Send</button>`)).status).toBe('warn');
  });
});

describe('a11y-autocomplete', () => {
  it('calls a fax field one', async () => {
    const message = async (body: string) => (await run(autocompleteRule, body)).message;
    expect(await message('<input type="tel" id="contact-fax">')).toContain('1 fax number input is');
    expect(await message('<input type="tel" id="contact-fax"><input type="email">')).toContain('2 email, telephone or fax inputs are');
    expect(await message('<input type="email">')).toContain('1 email or telephone input is');
  });
});
