import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { hiddenTextRule } from './hidden-text.js';

const verdict = async (body: string): Promise<string> => (await hiddenTextRule.run(createTestContext(`<html lang="en"><body>${body}</body></html>`))).status;
const STUFFED = 'cheap running shoes, buy cheap running shoes online, the best cheap running shoes store in town';
const CARDS = Array.from({ length: 9 }, (_, i) => `<a href="/apps/${i}">Application number ${i}</a>`).join('');

describe('content-hidden-text, text a framework shows', () => {
  const list = (condition: string): string => `<div style="display:none" ${condition}>${CARDS}</div>`;

  it.each([
    ['a control that names the state', `<div x-data="sorting()"><a href="#" x-on:click="sortBy('title')" :class="{ 'active': order === 'title' }">A to Z</a>${list(`x-show="order === 'title'"`)}</div>`],
    ['a control that sets it', `<div x-data="{ open: false }"><button @click="open = !open">More</button>${list('x-show="open"')}</div>`],
    ['a Vue checkbox', `<input type="checkbox" v-model="more">${list('v-show="more"')}`],
    ['an Angular button', `<button ng-click="more = true">More</button>${list('ng-show="more"')}`],
  ])('leaves out what %s shows', async (_, body) => {
    expect(await verdict(body)).toBe('pass');
  });

  it.each([
    ['a condition that is never true', `<div x-data="{ open: false }"><button @click="open = !open">Menu</button><p style="display:none" x-show="false">${STUFFED}</p></div>`],
    ['a condition no control speaks of', `<div x-data="{ open: false }"><button @click="open = !open">Menu</button><p style="display:none" x-show="seo">${STUFFED}</p></div>`],
    ["another component's control", `<div x-data="{ open: false }"><button @click="open = !open">Menu</button></div><div x-data="{ open: false }"><p style="display:none" x-show="open">${STUFFED}</p></div>`],
    ['a control inside the hidden text', `<div x-data="{ open: false }"><div style="display:none" x-show="open"><button @click="open = false">Close</button>${STUFFED}</div></div>`],
  ])('reports text under %s', async (_, body) => {
    expect(await verdict(body)).toBe('warn');
  });
});

describe('content-hidden-text, one of several alternatives', () => {
  const box = (name: string, style: string, text = `Get the installer for ${name}, or read how to build it from its source code.`): string =>
    `<div class="get-${name}"${style}><h2>Download for ${name}</h2><p>${text}</p></div>`;
  const AWAY = ' style="display: none;"';

  it('leaves out the boxes a script chooses from', async () => {
    expect(await verdict(box('windows', AWAY) + box('linux', AWAY) + box('unknown', ''))).toBe('pass');
  });

  it.each([
    ['one box is hidden', box('windows', AWAY) + box('unknown', '')],
    ['none is in view', box('windows', AWAY) + box('linux', AWAY)],
    ['the hidden ones are far longer', box('windows', AWAY, STUFFED.repeat(8)) + box('linux', AWAY, STUFFED.repeat(8)) + box('unknown', '')],
    ['the one in view is built otherwise', box('windows', AWAY) + box('linux', AWAY) + '<div class="get-started"><p>Welcome to the shop, where every pair of shoes is made by hand.</p></div>'],
    ['their names have nothing in common', `<div class="a"${AWAY}><h2>Shoes</h2><p>${STUFFED}</p></div><div class="b"${AWAY}><h2>Shoes</h2><p>${STUFFED}</p></div><div class="c"><h2>Shop</h2><p>${STUFFED}</p></div>`],
  ])('reports them where %s', async (_, body) => {
    expect(await verdict(body)).toBe('warn');
  });
});
