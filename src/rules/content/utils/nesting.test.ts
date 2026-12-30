import { describe, expect, it } from 'vitest';
import type { AnyNode } from 'domhandler';
import { createAuditContext } from '../../../crawler/fetcher.js';
import { parseHtml } from '../../../pages/parse-html.js';
import { keywordStuffingRule } from '../keyword-stuffing.js';
import { readingLevelRule } from '../reading-level.js';
import { nodesAbove, nodesWithin } from './nesting.js';

describe('nodesAbove and nodesWithin', () => {
  const $ = parseHtml('<main><div id=a><section id=b><p id=c>x <i id=d>y</i></p></section><div id=e>z</div></div><form id=f><p id=g>q</p></form></main>');

  it.each(['p', 'div, p', 'i', 'table'])('answer as .find() and .closest() do for "%s"', (selector) => {
    const all = $('*').toArray() as AnyNode[];
    const above = nodesAbove($, selector);
    const within = nodesWithin($, selector);
    expect(all.filter((el) => above.has(el))).toEqual(all.filter((el) => $(el).find(selector).length > 0));
    expect(all.filter((el) => within.has(el))).toEqual(all.filter((el) => $(el).closest(selector).length > 0));
  });
});

describe('the rules that read every block of a page', () => {
  const head = `<html lang="en"><body><main><h1>Chairs</h1><p>${'word '.repeat(300)}</p>`;
  // Each took from 40 seconds to minutes when every block searched the page again
  it.each([
    ['nested', head + '<div>'.repeat(20_000) + 'x'],
    ['side by side', head + '<p><a href="/plain">a</a><img src="/x.png"></p>'.repeat(20_000)],
  ])('finish on 20,000 blocks %s', async (_, html) => {
    const context = createAuditContext('https://site.test/', { html, $: parseHtml(html), headers: {}, statusCode: 200, responseTime: 1 } as never);
    await readingLevelRule.run(context);
    await keywordStuffingRule.run(context);
  }, 15_000);
});
