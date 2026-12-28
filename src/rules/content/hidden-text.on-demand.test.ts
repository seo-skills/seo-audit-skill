import { describe, expect, it } from 'vitest';
import type { AuditContext, AuditRule } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { hiddenTextRule } from './hidden-text.js';

const run = async (rule: AuditRule, body: string, extra: Partial<AuditContext> = {}, head = '') =>
  rule.run(createTestContext(`<html lang="en"><head>${head}</head><body>${body}</body></html>`, extra));

const TEXT = 'cheap running shoes, buy cheap running shoes online, the best cheap running shoes store in town';
const hidden = (id = 'more') => `<div id="${id}" style="display: none;"><p>${TEXT}</p></div>`;
const verdict = async (body: string) => (await run(hiddenTextRule, body)).status;

describe('content-hidden-text, text the page shows on demand', () => {
  it.each([
    ['a script a button runs', `${hidden()}<button onclick="toggleText()">Read more</button><script>function toggleText() { var points = document.getElementById('points'); var more = document.getElementById('more'); if (points.style.display === 'none') { more.style.display = 'none' } else { more.style.display = 'inline' } }</script>`],
    ['a tab that names it', `<ul><li onclick="showTab('more', 'link')">ROI</li></ul>${hidden()}`],
    ['the result of a calculator', `${hidden()}<script>document.getElementById("more").innerText = "Fill in all fields"; document.getElementById("more").style.display = "block";</script>`],
    ['jQuery', `${hidden()}<script>$('#open').click(function () { $('#more').slideToggle(); });</script>`],
    ['aria-controls', `<button aria-expanded="false" aria-controls="more">Read more</button>${hidden()}`],
    ['a button just before it', `<button onclick="this.nextElementSibling.style.display='block'">Read more</button>${hidden('')}`],
  ])('leaves out text opened by %s', async (_, body) => {
    expect(await verdict(body)).toBe('pass');
  });

  it.each([
    ['no control', hidden()],
    ['a control of something else', `<button aria-controls="menu" onclick="openMenu('menu')">Menu</button>${hidden()}`],
    ['page data that repeats the markup', `${hidden()}<script>self.__data.push("<div id='more' style='display: none;'>")</script>`],
    ['a script that only hides it', `${hidden()}<script>document.getElementById('more').style.display = 'none'; var x = $('#more').text();</script>`],
    ['a script that shows something else', `${hidden()}<script>var more = document.getElementById('more'); var menu = document.getElementById('menu'); menu.style.display = 'block';</script>`],
    ['a control inside the hidden text', `<div id="more" style="display:none"><p>${TEXT}</p><button onclick="hide('more')">Close</button></div>`],
  ])('still reports stuffed text with %s', async (_, body) => {
    expect(await verdict(body)).toBe('warn');
  });
});

describe('content-hidden-text, styles that leave the text in view', () => {
  it('reads the size a part of a font-size:0 box sets for itself', async () => {
    expect(await verdict(`<div style="font-size:0; text-align:left;"><div style="display:inline-block"><p style="font-size:14px">${TEXT}</p></div></div>`)).toBe('pass');
  });

  it('still reports text that font-size:0 leaves without a size', async () => {
    expect(await verdict(`<div style="font-size:0">${TEXT}</div>`)).toBe('warn');
    expect(await verdict(`<div style="font-size:0"><p style="font-size:2em">${TEXT}</p></div>`)).toBe('warn');
    expect(await verdict(`<div style="font-size:0">${TEXT}<span style="font-size:14px">Hi</span></div>`)).toBe('warn');
    // In view by its own size, and taken out again
    expect(await verdict(`<div style="font-size:0"><p style="font-size:14px;display:none">${TEXT}</p></div>`)).toBe('warn');
  });

  it('does not take opacity:0 alone for hidden, and reads what is inside it', async () => {
    expect(await verdict(`<div role="region" style="opacity:0"><p>${TEXT}</p></div>`)).toBe('pass');
    expect(await verdict(`<div style="opacity:0"><p style="display:none">${TEXT}</p></div>`)).toBe('warn');
  });
});
