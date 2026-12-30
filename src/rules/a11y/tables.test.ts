/** Which tables hold data, and which of those need more than plain header cells */
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditRule } from '../../types.js';
import { tableCaptionRule } from './table-caption.js';
import { tableHeadersRule } from './table-headers.js';

type Case = [what: string, rule: AuditRule, html: string, status: string, message?: RegExp];

const check = (cases: Case[]) =>
  it.each(cases)('%s', async (_what, rule, html, status, message) => {
    const result = await rule.run(createTestContext(html));
    expect(result.status, result.message).toBe(status);
    if (message) expect(result.message + JSON.stringify(result.details)).toMatch(message);
  });

const inner = '<table><tr><td>Home</td></tr><tr><td>News</td></tr></table>';
const frame = (extra = '') => `<table>${extra}<tr><td>${inner}</td><td>Text</td></tr><tr><td>A</td><td>B</td></tr></table>`;
const prices = '<tr><th>Size</th><th>Price</th></tr>';

describe('the frame of a page built with tables', () => {
  check([
    ['needs no headers', tableHeadersRule, frame(), 'pass'],
    ['needs no caption', tableCaptionRule, frame(), 'pass'],
    ['one with headers is data', tableCaptionRule, frame('<tr><th>Part</th><th>Text</th></tr>'), 'warn'],
    ['a data table without headers', tableHeadersRule, '<table><tr><td><b>Size</b></td><td><b>Price</b></td></tr><tr><td>S</td><td>10</td></tr></table>', 'fail'],
    ["rows of a table inside are not the outer one's", tableCaptionRule, '<table><caption></caption><tr><td></td><td><table><tr><td>Hello</td></tr><tr><td>Bye</td></tr></table></td></tr></table>', 'pass'],
  ]);
});

describe('cells that span', () => {
  const span = (attributes: string, head = prices) => `<table>${head}<tr><td ${attributes}>S</td><td>10</td></tr><tr><td>M</td><td>12</td></tr></table>`;
  const corner = (first: string) => `<table><tr>${first}<th scope="col">Free</th><th scope="col">Pro</th></tr><tr><th scope="row">Seats</th><td>1</td><td>5</td></tr><tr><th scope="row">Logs</th><td colspan="2">Yes</td></tr></table>`;
  check([
    ['a span of one is none', tableHeadersRule, span('colspan="1" rowspan="1"', '<tr><th colspan="1">Size</th><th colspan="1">Price</th></tr>'), 'pass'],
    ['a body cell that spans under one row of headers', tableHeadersRule, span('rowspan="2"'), 'pass'],
    ['a header that spans', tableHeadersRule, span('', '<tr><th colspan="2">Size</th><th>Price</th></tr><tr><th>EU</th><th>US</th><th>USD</th></tr>'), 'warn', /needs a scope on every header/],
    ['a body cell that runs to the end under headers of both kinds', tableHeadersRule, `<table>${prices}<tr><th>S</th><td rowspan="0">10</td></tr></table>`, 'warn', /needs a scope on every header/],
    ['an empty corner without a scope', tableHeadersRule, corner('<th></th>'), 'pass'],
    ['a corner with a word and no scope', tableHeadersRule, corner('<th>Plan</th>'), 'warn'],
    ['headers that start again, each with its scope', tableHeadersRule, corner('<th></th>').replace('</table>', '<tr><th scope="col">Region</th><th scope="col">EU</th><th scope="col">US</th></tr></table>'), 'warn', /start again below the data/],
  ]);
});

describe('tables a figure names', () => {
  const figure = (caption: string, more = '') => `<figure><table>${prices}<tr><td>S</td><td>10</td></tr></table>${more}<figcaption>${caption}</figcaption></figure>`;
  check([
    ['with a caption', tableCaptionRule, figure('Prices by size'), 'pass'],
    ['with an empty one', tableCaptionRule, figure(' '), 'warn'],
    ['with one for two tables', tableCaptionRule, figure('Prices', `<table>${prices}<tr><td>M</td><td>12</td></tr></table>`), 'warn'],
  ]);
});
