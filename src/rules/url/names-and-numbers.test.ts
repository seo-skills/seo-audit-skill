/** Parts of an address that are a name, a date or a value, and are no mistake */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { lengthRule } from './length.js';
import { parametersRule } from './parameters.js';

const SITE = 'https://example.com';
const at = (path: string, { title = '', head = '', to }: { title?: string; head?: string; to?: string } = {}) =>
  createTestContext(`<html><head><title>${title}</title>${head}</head><body></body></html>`, { url: SITE + path, ...(to && { finalUrl: SITE + to }) });
const linking = (href: string) => ({ ...at('/a'), links: [{ href, text: 'x', isInternal: true }] as never });

describe('the address a redirect leads to', () => {
  const long = `/go?to=${'a'.repeat(90)}&b=1&c=2`;

  it('is the one a search result shows', async () => {
    expect(await lengthRule.run(at(long, { to: '/home' }))).toMatchObject({ status: 'pass', message: 'Final URL length is 24 characters (good, <= 75)', details: { finalUrl: `${SITE}/home` } });
    expect((await parametersRule.run(at(long, { to: '/home' }))).status).toBe('pass');
    expect((await lengthRule.run(at(long))).status).toBe('warn');
    expect((await lengthRule.run(at('/go', { to: long }))).status).toBe('warn');
  });
});

describe('url-parameters', () => {
  it('takes the "?" of an address carried as a value for a part of it', async () => {
    for (const query of ['return_to=/news?page=2', 'a=1&u=https://example.org/x?y=1', 'to=%2Fnews?page=2']) {
      expect([query, (await parametersRule.run(linking(`${SITE}/go?${query}`))).status]).toEqual([query, 'pass']);
    }
  });

  it('still reports two queries joined, and a repeated parameter', async () => {
    for (const query of ['a=1?b=2', 'a=1&b=2?c=3', '?a=1', 'to=/news?a=1&x=1&x=2']) {
      expect([query, (await parametersRule.run(linking(`${SITE}/go?${query}`))).status]).toEqual([query, 'warn']);
    }
  });
});
