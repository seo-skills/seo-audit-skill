/** What a phone draws when the page opens: boxes held in, dialogs that wait, and the size of text */
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditRule } from '../../types.js';
import { fontSizeRule } from './font-size.js';
import { horizontalScrollRule } from './horizontal-scroll.js';
import { imageMapsRule } from './image-maps.js';
import { interstitialsRule } from './interstitials.js';

type Case = [what: string, rule: AuditRule, html: string, status: string, message?: RegExp];

const check = (cases: Case[]) =>
  it.each(cases)('%s', async (_what, rule, html, status, message) => {
    const result = await rule.run(createTestContext(html));
    expect(result.status, result.message).toBe(status);
    if (message) expect(result.message + JSON.stringify(result.details)).toMatch(message);
  });

describe('wide boxes', () => {
  const phone = '<meta name="viewport" content="width=device-width, initial-scale=1">';
  const css = `${phone}<link rel="stylesheet" href="/a.css">`;
  const wide = '<div style="width:900px">A</div>';
  check([
    ['one nothing holds', horizontalScrollRule, `${css}${wide}`, 'warn', /cut off at its edge/],
    ['one in a box that scrolls', horizontalScrollRule, `${css}<div class="overflow-x-auto">${wide}</div>`, 'not-measured'],
    ["one the page's own CSS clips", horizontalScrollRule, `${css}<style>.frame{overflow:hidden}</style><div class="frame">${wide}</div>`, 'not-measured'],
    ['one only <body> clips', horizontalScrollRule, `${css}<style>body{overflow-x:hidden}</style>${wide}`, 'warn'],
    ['one capped by its class', horizontalScrollRule, `${css}<div class="max-w-full" style="width:900px">A</div>`, 'not-measured'],
    ['the box around a picture', horizontalScrollRule, `${css}<div class="wp-caption" style="width:900px">A</div>`, 'not-measured', /^1 box WordPress puts .* 900px wide/],
    ['the same on a page without CSS', horizontalScrollRule, `${phone}<div class="wp-caption" style="width:900px">A</div>`, 'warn'],
  ]);
});

describe('dialogs', () => {
  const dialog = (attributes: string, inside = 'Join our newsletter') => `<div role="dialog" aria-modal="true" ${attributes}>${inside}</div>`;
  check([
    ['an open one', interstitialsRule, dialog('style="position:fixed;inset:0"'), 'fail'],
    ['one in a template', interstitialsRule, `<template>${dialog('style="position:fixed;inset:0"')}</template>`, 'pass'],
    ["one the page's own CSS closes", interstitialsRule, `<style>.box{display:none}</style>${dialog('class="box"')}`, 'pass'],
    ['one a script opens with the page', interstitialsRule, '<script>window.onload = () => widget.showPopup();</script>', 'warn'],
    ['one a later call opens', interstitialsRule, '<script>$(function(){ function later(){ widget.showPopup(); } });</script>', 'pass'],
  ]);
});

describe('image maps', () => {
  check([
    ['one without an area', imageMapsRule, '<img src="/a.png" usemap="#m"><map name="m"></map>', 'pass'],
    ['one with an area', imageMapsRule, '<img src="/a.png" usemap="#m"><map name="m"><area shape="rect" coords="0,0,9,9" href="/"></map>', 'warn'],
  ]);
});

describe('font sizes written on the page', () => {
  const text = 'Words to read on a phone.';
  const css = '<link rel="stylesheet" href="/a.css">';
  const sized = (size: string, around = 'div') => `<p>${text.repeat(9)}</p><${around}><span style="font-size:${size}">${text}</span></${around}>`;
  check([
    ['9pt is 12px', fontSizeRule, sized('9pt'), 'not-measured'],
    ['8pt is not', fontSizeRule, sized('8pt'), 'warn', /10\.7px/],
    ['a share of a size no CSS here states', fontSizeRule, css + sized('0.7em'), 'not-measured'],
    ['a share of 16px', fontSizeRule, sized('0.7em'), 'warn', /11\.2px/],
    ['a share of a heading', fontSizeRule, sized('0.7em', 'h3'), 'not-measured'],
    ['a share of a stated size', fontSizeRule, `${css}<p>${text.repeat(9)}</p><div style="font-size:14px"><span style="font-size:.7em">${text}</span></div>`, 'warn', /9\.8px/],
    ['text only a wide screen shows', fontSizeRule, `<p>${text.repeat(9)}</p><p class="max-md:hidden" style="font-size:10px">${text}</p>`, 'not-measured'],
    ['a small body whose texts have sizes', fontSizeRule, `<style>body{font-size:10px}.font_8{font:var(--font_8)}</style><p class="font_8">${text}</p>`, 'not-measured'],
    ['a small body and cells as small', fontSizeRule, `<style>body,td{font-size:9px}</style><table><tr><td>${text}</td></tr></table>`, 'fail', /base font size is 9px/],
    ['a small body that reaches the text', fontSizeRule, `<style>body{font-size:10px}.font_8{font:var(--font_8)}</style><p>${text}</p>`, 'fail', /base font size is 10px/],
  ]);
});
