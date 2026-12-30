/** Landmarks, lists, roles and ids: what is on the page a visitor meets, and what a template or a streamed part only holds */
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditRule } from '../../types.js';
import { ariaRequiredRule } from './aria-required.js';
import { duplicateIdRule } from './duplicate-id.js';
import { landmarkRegionsRule } from './landmark-regions.js';
import { listStructureRule } from './list-structure.js';
import { mainLandmarkRule } from './main-landmark.js';
import { presentationRoleConflictRule } from './presentation-role-conflict.js';
import { skipLinkRule } from './skip-link.js';
import { validLangElementRule } from './valid-lang-element.js';
import { xmlLangMismatchRule } from './xml-lang-mismatch.js';

type Case = [what: string, rule: AuditRule, html: string, status: string, message?: RegExp];

const check = (cases: Case[]) =>
  it.each(cases)('%s', async (_what, rule, html, status, message) => {
    const result = await rule.run(createTestContext(html));
    expect(result.status, result.message).toBe(status);
    if (message) expect(result.message + JSON.stringify(result.details)).toMatch(message);
  });

const nav = (links = 12) => `<nav>${Array.from({ length: links }, (_, at) => `<a href="/${at}">Page ${at}</a>`).join('')}</nav>`;
const content = '<main id="main"><h1>Title</h1><p>Text of the page.</p></main>';

describe('a template and a streamed part', () => {
  const streamed = (first: string, late: string) =>
    `<div><!--$?--><template id="B:0"></template>${first}<!--/$--></div><div hidden id="S:0">${late}</div><script>$RC("B:0","S:0")</script>`;
  check([
    ['an id in a template', duplicateIdRule, '<p id="a">A</p><template><p id="a">A</p></template>', 'pass'],
    ['an id used twice', duplicateIdRule, '<label for="a">A</label><input id="a"><input id="a">', 'fail'],
    ['a <main> in a template', mainLandmarkRule, `<template><main></main></template>${content}`, 'pass'],
    ['two on the page', mainLandmarkRule, `<main></main>${content}`, 'warn'],
    ['one in the place of the one shown while it loads', mainLandmarkRule, streamed('<main>Loading</main>', content), 'pass'],
    ['a skip link that is streamed', skipLinkRule, streamed('', `<a href="#main">Skip to content</a>${nav()}${content}`), 'pass'],
  ]);
});

describe('skip links', () => {
  const bar = nav(11).replace(/nav>/g, 'div>');
  check([
    ['one after a bar of links', skipLinkRule, `${bar}<a href="#main">Skip to content</a>${nav()}${content}`, 'pass'],
    ['one after the menu it was to skip', skipLinkRule, `${nav()}<a href="#main">Skip to content</a>${content}`, 'warn', /comes after the menu, \d+ stops/],
    ['an entry of the menu that far in', skipLinkRule, `${bar}<a href="#main">Overview</a>${nav()}${content}`, 'warn', /^No skip link/],
    ['a button', skipLinkRule, `<button>Skip to content</button>${nav()}${content}`, 'not-measured', /is a button/],
    ['one that leads to the menu', skipLinkRule, `<a href="#menu">Jump to navigation</a><div id="menu">${nav()}</div>${content}`, 'warn', /leads to the menu/],
    ['none', skipLinkRule, `${nav()}${content}`, 'warn', /^No skip link/],
  ]);
});

describe('lists and roles', () => {
  check([
    ['a <style> in a list', listStructureRule, '<ul><style>li{color:red}</style><li>A</li></ul>', 'pass'],
    ['an item in the slot of a list', listStructureRule, '<my-menu><template shadowrootmode="open"><ul><slot></slot></ul></template><li>A</li></my-menu>', 'pass'],
    ['an item in no list', listStructureRule, '<div><li>A</li></div>', 'fail'],
    ['an option its list box owns', ariaRequiredRule, '<div role="listbox" aria-owns="o"></div><div id="o" role="option" aria-selected="false">A</div>', 'pass'],
    ['an option of none', ariaRequiredRule, '<div role="option" aria-selected="false">A</div>', 'warn'],
    ['a picture kept from a screen reader', presentationRoleConflictRule, '<div aria-hidden="true"><img role="presentation" alt="" aria-label="A" src="/a.png"></div>', 'pass'],
    ['two reasons on one element', presentationRoleConflictRule, '<button role="presentation" tabindex="0" aria-label="A">A</button>', 'warn', /^1 /],
    ['menus of which one is hidden', landmarkRegionsRule, `<header>${nav(2)}</header><nav hidden><a href="/">A</a></nav>${content}<footer>End</footer>`, 'pass'],
  ]);
});

describe('language tags', () => {
  check([
    ['a private tag', validLangElementRule, '<p lang="x-unicode">A</p>', 'warn', /private use/],
    ['one that is not a tag', validLangElementRule, '<p lang="english_us">A</p>', 'warn', /not valid BCP 47/],
    ['the same language, once with its country', xmlLangMismatchRule, '<html lang="en" xml:lang="en-US"><body></body></html>', 'pass'],
    ['two languages', xmlLangMismatchRule, '<html lang="en" xml:lang="tr"><body></body></html>', 'warn'],
  ]);
});
