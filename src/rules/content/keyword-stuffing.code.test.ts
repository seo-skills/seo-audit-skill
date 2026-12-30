/** Code between the words of a page is not said to a reader, and neither are the names of linked products its text */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { keywordStuffingRule } from './keyword-stuffing.js';

const card = (n: number): string => `<li><h3><a href="/collections/men/${n}">Coat number ${n}</a></h3></li>`;
const list = (about: string) =>
  createTestContext(
    `<html lang="en"><body><main><h1>Men</h1><ul>${Array.from({ length: 12 }, (_, n) => card(n)).join('')}</ul>${about}</main></body></html>`,
    { url: 'https://shop.test/collections/men' }
  );
const wear = 'We cut each coat by hand in our own workshop, line it with silk and send it to you in a box made of paper. ';

describe('content-keyword-stuffing', () => {
  it('does not read a style sheet among the words about a list', async () => {
    const styles = Array.from({ length: 30 }, (_, n) => `.tooltip-${n} { important left important width important }`).join(' ');
    const { details } = await keywordStuffingRule.run(list(`<div>${wear.repeat(2)}<style>${styles}</style></div>`));
    expect((details as { totalWords: number }).totalWords).toBeLessThan(60);
  });

  it('does not read the names of the products on a picture as text about the list', async () => {
    const names = Array.from({ length: 40 }, (_, n) => `<button><a href="/products/${n}">Male black leather boots with zip ${n}</a></button>`).join(' ');
    const { details } = await keywordStuffingRule.run(list(`<div>${names}</div>`));
    expect((details as { totalWords: number }).totalWords).toBe(0);
  });
});
