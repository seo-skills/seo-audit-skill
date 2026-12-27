import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { MAX_DEPTH, parseHtml } from './parse-html.js';
import { calculateDomStats } from '../rules/perf/dom-size.js';
import { textLines } from '../diff/lines.js';

const depthOf = (node: AnyNode): number => {
  let depth = 0;
  for (let at: AnyNode | null = node; at; at = at.parent) if (at.type !== 'root') depth++;
  return depth;
};

/** The links between nodes agree with the lists of children */
function expectSoundTree(root: AnyNode): number {
  let deepest = 0;
  const work: Array<[AnyNode, number]> = [[root, 0]];
  while (work.length > 0) {
    const [node, depth] = work.pop()!;
    if (node.type === 'tag') deepest = Math.max(deepest, depth);
    if (!('children' in node)) continue;
    node.children.forEach((child, i) => {
      if (child.parent !== node || child.prev !== (node.children[i - 1] ?? null) || child.next !== (node.children[i + 1] ?? null)) {
        throw new Error(`broken links at depth ${depth}`);
      }
      work.push([child, depth + 1]);
    });
  }
  return deepest;
}

describe('parseHtml', () => {
  it('gives the document cheerio gives when nothing is too deep', () => {
    const page = `<!doctype html><html lang=tr><head><title>a</title><template><p>t</p></template></head><body>${'<div>'.repeat(MAX_DEPTH - 3)}<p>end</p>tail</body></html>`;
    const $ = parseHtml(page);
    expect(depthOf($('p').last()[0]!)).toBe(MAX_DEPTH);
    expect($.html()).toBe(cheerio.load(page).html());
    expect(expectSoundTree($.root()[0]!)).toBe(MAX_DEPTH);
  });

  it('puts what is deeper on the last level, in document order, with its text', () => {
    // The first <div> of the ladder is level 3
    const $ = parseHtml(`<body>${'<div>'.repeat(MAX_DEPTH - 2)}a<b id=1>b<i id=2>c<u id=3>d</u></i>e</b><s id=4>f</s>`);
    expect($('[id]').toArray().map((el) => [$(el).attr('id'), depthOf(el), $(el).text()])).toEqual([
      ['1', MAX_DEPTH, 'be'],
      ['2', MAX_DEPTH, 'c'],
      ['3', MAX_DEPTH, 'd'],
      ['4', MAX_DEPTH, 'f'],
    ]);
    expectSoundTree($.root()[0]!);
  });

  // domutils' recursive and quadratic walks: without the limit each of these threw or took a minute
  // (5,000 <div>: parse5's own time is quadratic for block elements)
  it.each([
    ['<div>', 5_000],
    ['<span>', 20_000],
    ['<b>', 20_000],
    ['<svg><g>', 20_000],
    ['<template>', 20_000],
    ['<section><h2>x</h2>', 5_000],
  ])('reads deeply nested %s', (open, times) => {
    const html = `<body>${open.repeat(times)}<a href=/x>last</a>`;
    const $ = parseHtml(html);
    expect(expectSoundTree($.root()[0]!)).toBeLessThanOrEqual(MAX_DEPTH + 3);
    expect($('a').text()).toBe('last');
    expect($.html()).toContain('last');
    expect($('body').has('a').length).toBe(1);
    expect($('a').parents().length).toBeLessThanOrEqual(MAX_DEPTH + 3);
    expect(() => textLines(html)).not.toThrow();
  });

  it('still reports how deep and wide the page was written', () => {
    const page = `<body><p><i></i><b></b></p>${'<div><s>x</s>'.repeat(1500)}<ul>${'<li>x'.repeat(9)}</ul>`;
    expect(calculateDomStats(parseHtml(page))).toEqual(calculateDomStats(cheerio.load(page)));
    expect(calculateDomStats(parseHtml(page))).toMatchObject({ maxDepth: 1502, maxChildren: 9 });
  });

  it('keeps the content of a template inert', () => {
    const $ = parseHtml(`<body>${'<div>'.repeat(MAX_DEPTH)}<template><p>${'<i>'.repeat(50)}x</i></p></template>`);
    const holder = $('template')[0] as Element;
    expect(holder.children[0]!.type).toBe('root');
    expect($('div').children('p, i')).toHaveLength(0);
  });

  it('reads halves of surrogate pairs as U+FFFD and keeps whole pairs', () => {
    expect(() => cheerio.load('<p>\uDC00\uDC00</p>')).toThrow(RangeError);
    const $ = parseHtml('<p title="\uD800">\uDC00\uDC00 \u{1F600}</p>');
    expect($('p').text()).toBe('\uFFFD\uFFFD \u{1F600}');
    expect($('p').attr('title')).toBe('\uFFFD');
  });

  it('finds the same under an element with thousands of children', () => {
    const page = `<body><main>${'<p class=a><a href=/x><b>t</b></a><i></i></p><h2>x</h2>'.repeat(1500)}</main>`;
    const mine = parseHtml(page);
    const plain = cheerio.load(page);
    for (const selector of ['*', 'a', 'p > a[href]', 'body p b', 'h2 + p', 'h2 ~ p i', 'i:empty, b', 'p:has(b)', 'p:not(:has(b))', 'p:first', ':scope > h2', '> p', 'nothing', '']) {
      const found = [mine, plain].map(($) => {
        const all = $('*').toArray();
        const place = new Map(all.map((el, i) => [el, i]));
        return $('main').find(selector).toArray().map((el) => place.get(el));
      });
      expect(found[0], selector).toEqual(found[1]);
    }
    expect(mine('main').find('a').end().is('main')).toBe(true);
  });

  it('searches 200,000 children without comparing them with each other', () => {
    const $ = parseHtml(`<body>${'<i></i>'.repeat(200_000)}<a>x</a>`);
    const started = performance.now();
    expect($('body').find('a').length).toBe(1);
    // About 0.1 s; 15 s through domutils
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
