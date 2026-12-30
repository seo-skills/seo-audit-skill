/**
 * The bounded parser gives parse5's document, and gives it in time on pages
 * that keep elements open without end. A small `limit` puts elements aside
 * on small pages, which a real page never reaches.
 */
import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';
import { openElementLimit, parseBounded } from './bounded-parser.js';
import { parseHtml } from './parse-html.js';
import { calculateDomStats } from '../rules/perf/dom-size.js';

/** Every node with its depth, name, text and attributes, in document order */
function shape(root: AnyNode): string {
  const lines: string[] = [];
  const work: Array<[AnyNode, number]> = [[root, 0]];
  while (work.length > 0) {
    const [node, depth] = work.pop()!;
    const { type, name, namespace, attribs, data } = node as unknown as Record<string, unknown>;
    lines.push(JSON.stringify([depth, type, name, namespace, attribs, data]));
    if ('children' in node) for (const child of [...node.children].reverse()) work.push([child, depth + 1]);
  }
  return lines.join('\n');
}
const plain = (html: string, scriptingEnabled = true) => shape(cheerio.load(html, { scriptingEnabled }).root()[0]!);

/** Tag soup, the same for the same seed */
function soup(seed: number): string {
  const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pick = <T>(from: T[]): T => from[Math.floor(next() * from.length)]!;
  const tags = 'div p b i a font nobr table tr td th tbody caption col li ul dl dd template svg g foreignObject title math mi select option form button object h1 h2 span pre script style noscript body html head br ruby rt'.split(' ');
  return Array.from({ length: 5 + Math.floor(next() * 250) }, () => {
    const kind = next();
    if (kind < 0.55) return `<${pick(tags)}${next() < 0.2 ? ` id=${Math.floor(next() * 4)}` : ''}>`;
    if (kind < 0.85) return `</${pick(tags)}>`;
    return pick(['x', ' ', '<!-- <div> -->', '&amp;', '<', '</', '<!doctype html>', '<i title="<div>">']);
  }).join('');
}

describe('parseBounded', () => {
  it('gives the document parse5 gives, with and without scripting', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const html = soup(seed);
      expect(shape(parseBounded(html, seed % 2 === 0)), html).toBe(plain(html, seed % 2 === 0));
    }
  });

  it('survives any soup when it has to put elements aside', () => {
    for (let seed = 1; seed <= 400; seed++) {
      for (const limit of [12, 24]) expect(() => parseBounded(soup(seed), true, limit), soup(seed)).not.toThrow();
    }
  });

  it.each([
    ['closed in order', `${'<div>'.repeat(300)}x${'</div>y'.repeat(300)}z`],
    ['never closed', `${'<section><h2>x</h2>'.repeat(300)}`],
    ['closed by an outer cell', `<table><tr><td>${'<div><span>'.repeat(200)}x</td><td>next</td></tr></table>after`],
    ['closed by a template', `<template>${'<div>'.repeat(200)}x</template><p>after</p>`],
    ['templates in templates', `${'<template><div>'.repeat(100)}x${'</div></template>y'.repeat(100)}`],
    ['open templates at the end', `<div>${'<template><p>'.repeat(100)}`],
  ])('gives the same document with elements put aside: %s', (_, html) => {
    expect(shape(parseBounded(html, true, 24))).toBe(plain(html));
  });

  it('looks through all open elements on a page of up to 10,000 tags', () => {
    expect(openElementLimit('<p>'.repeat(9_999))).toBeGreaterThanOrEqual(10_000);
    expect(openElementLimit('<p>'.repeat(1_000_000))).toBe(1024);
  });

  it('knows an attribute given twice among very many', () => {
    const html = `<i ${Array.from({ length: 200 }, (_, i) => `a${i}=1`).join(' ')} a3=2 A150=2 b=1 b=2>x</i><i a3=5>`;
    expect(shape(parseBounded(html))).toBe(plain(html));
  });

  // Each took parse5 from 20 seconds to minutes, or ran out of memory. Well under a second each on a quiet machine
  it.each<[string, string]>([
    ['<div>', '<div>'.repeat(100_000)],
    ['<ul><li>', '<ul><li>'.repeat(60_000)],
    ['<a><div>', '<a><div>'.repeat(60_000)],
    ['<template><div>', '<template><div>'.repeat(30_000)],
    ['<object>', '<object>'.repeat(60_000)],
    ['<div> then </p>', '<div>'.repeat(50_000) + '</p>'.repeat(50_000)],
    ['<b> with ids', Array.from({ length: 40_000 }, (_, i) => `<b id=${i}>`).join('')],
    ['<p><b> with ids', Array.from({ length: 15_000 }, (_, i) => `<p><b id=${i}>`).join('')],
    ['attributes', `<i ${Array.from({ length: 100_000 }, (_, i) => `a${i}`).join(' ')}>`],
  ])('reads 500 KB of %s in seconds', (_, html) => {
    const started = performance.now();
    parseHtml(`<body>${html}`);
    expect(performance.now() - started).toBeLessThan(8_000);
  });

  it('keeps the depth and the element count of a page that nests without end', () => {
    const script = `<script>"${'<div>'.repeat(5_000)}"</script><style>/*${'<div>'.repeat(5_000)}*/</style><!--${'<div>'.repeat(5_000)}--><i title="${'<div>'.repeat(5_000)}"></i>`;
    expect(calculateDomStats(parseHtml(`<body>${script}`))).toMatchObject({ maxDepth: 1, totalNodes: 3 });
    expect(calculateDomStats(parseHtml(`<body>${'<div>'.repeat(50_000)}`))).toMatchObject({ maxDepth: 50_000, totalNodes: 50_000 });
  });
});
