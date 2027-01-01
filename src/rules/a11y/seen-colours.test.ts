/** Colours and focus styles the page itself states: which of them reach a visitor */
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditRule } from '../../types.js';
import { colorContrastRule } from './color-contrast.js';
import { focusVisibleRule } from './focus-visible.js';

type Case = [what: string, rule: AuditRule, html: string, status: string, message?: RegExp];

const check = (cases: Case[]) =>
  it.each(cases)('%s', async (_what, rule, html, status, message) => {
    const result = await rule.run(createTestContext(html));
    expect(result.status, result.message).toBe(status);
    if (message) expect(result.message + JSON.stringify(result.details)).toMatch(message);
  });

describe('contrast', () => {
  const pale = 'style="color:#ccc;background:#fff"';
  check([
    ['pale text', colorContrastRule, `<p ${pale}>Text</p>`, 'warn'],
    ['a box without words', colorContrastRule, `<p ${pale}>&nbsp;</p>`, 'not-measured'],
    ['words only a screen reader meets', colorContrastRule, `<p ${pale}><span class="sr-only">Text</span></p>`, 'not-measured'],
    ["light text on a dark box of the page's own CSS", colorContrastRule, '<style>:root{--night:#101113}.hero{background:var(--night)}</style><div class="hero"><p style="color:#c9c9d1">Text</p></div>', 'not-measured'],
    ['on a light one', colorContrastRule, '<style>.hero{background:#fff}</style><div class="hero"><p style="color:#c9c9d1">Text</p></div>', 'warn', /contrast"/],
    ['light text in a box a stylesheet draws', colorContrastRule, '<link rel="stylesheet" href="/a.css"><div class="hero"><p style="color:#c9c9d1">Text</p></div>', 'not-measured', /set what is behind 1 light gray text/],
    ['light code on a dark block', colorContrastRule, '<pre style="background-color:rgba(18,18,18,1)"><code><div class="line"><span class="s" style="color:#c9c9d1">let a</span></div></code></pre>', 'not-measured'],
    ["an image over a colour of the page's own CSS", colorContrastRule, '<style>.hero{background-color:rgba(9,9,9,var(--a,1))}</style><div class="hero" style="background-image:url(/a.jpg)">Sale</div>', 'not-measured'],
    ['an image over a colour a stylesheet may set', colorContrastRule, '<link rel="stylesheet" href="/a.css"><div class="hero" style="background-image:url(/a.jpg)">Sale</div>', 'warn', /stylesheets, not read here/],
    ['words pushed off the page', colorContrastRule, '<a href="/" style="color:#ccc;background:#fff;text-indent:-9999px">Home</a>', 'not-measured'],
  ]);
});

describe('focus styles', () => {
  const link = '<a class="link" href="/">Home</a>';
  check([
    ['an underline', focusVisibleRule, `<style>.link:focus{outline:none;text-decoration:underline}</style>${link}`, 'pass'],
    ['a border on one side', focusVisibleRule, `<style>.link:focus{outline:none;border-bottom-color:#000}</style>${link}`, 'pass'],
    ['nothing', focusVisibleRule, `<style>.link:focus{outline:none;text-decoration:none}</style>${link}`, 'warn'],
    ['one drawn once the keyboard is used', focusVisibleRule, `<style>.link{outline:none}.keyboard-navigation .link:focus{outline:2px solid}</style>${link}`, 'pass'],
    ['a list of tabs that hands the focus on', focusVisibleRule, '<div role="tablist" tabindex="0" style="outline:none"><button role="tab">A</button></div>', 'pass'],
    ['a button without an outline', focusVisibleRule, '<button style="outline:none">A</button>', 'warn'],
    ['the CSS that was not read is counted', focusVisibleRule, '<link rel="stylesheet" href="/a.css"><style>.btn{outline:none}</style><button class="btn">A</button>', 'warn', /1 external stylesheet not read/],
  ]);
});
