import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { tableCaptionRule } from './table-caption.js';
import { tableHeadersRule } from './table-headers.js';

const rows = '<tr><td><a href="/a">Prev</a></td><td><a href="/b">Up</a></td></tr><tr><td>Chapter 1</td><td>Chapter 3</td></tr>';
const statuses = async (html: string) => [
  (await tableHeadersRule.run(createTestContext(html))).status,
  (await tableCaptionRule.run(createTestContext(html))).status,
];

describe('a table that lays out navigation', () => {
  it.each([
    `<table summary="Navigation footer">${rows}</table>`,
    `<div class="navfooter"><table>${rows}</table></div>`,
    `<nav><table>${rows}</table></nav>`,
  ])('needs no headers and no caption: %s', async (html) => {
    expect(await statuses(html)).toEqual(['pass', 'pass']);
  });

  it('is told by what names it: a list of links without headers is still reported', async () => {
    expect(await statuses(`<table>${rows}</table>`)).toEqual(['fail', 'warn']);
    expect(await statuses(`<nav><table><tr><th>Name</th><th>Page</th></tr>${rows}</table></nav>`)).toEqual(['pass', 'warn']);
  });
});
