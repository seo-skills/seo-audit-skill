import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { articleLinksRule } from './article-links.js';

const words = (count: number): string => Array.from({ length: count }, (_, i) => `word${i}`).join(' ');
const links = (count: number): string => Array.from({ length: count }, (_, i) => `<div><a href="/p${i}">Page ${i}</a></div>`).join('');

const post = (count: number): string =>
  `<html><head><meta property="og:type" content="article"></head><body><h1>Release notes</h1><article><p>${words(count)} <a href="/docs">docs</a></p></article><div>${links(35)} ${words(60)}</div></body></html>`;

describe('a short post on a page without <main>', () => {
  it('is not judged by the links around it', async () => {
    const result = await articleLinksRule.run(createTestContext(post(60), { url: 'https://example.com/blog/release' }));
    expect(result.status).toBe('pass');
    expect(result.message).toContain('too short');
  });
});

it('counts an address to write to, to call or to run a script for no link', async () => {
  const other = '<a href="mailto:jane@example.com">Write</a> <a href="tel:+15550100">Call</a> <a href="javascript:print()">Print</a>';
  const counted = async (more: string) => {
    const html = `<html><head><meta property="og:type" content="article"></head><body><main><h1>Lamps</h1><p>${words(900)} <a href="/docs">docs</a> ${more}</p></main></body></html>`;
    const { details, status } = await articleLinksRule.run(createTestContext(html, { url: 'https://example.com/blog/lamps' }));
    return { ...details, status };
  };
  expect(await counted(other)).toEqual(await counted('Write Call Print'));
  expect(await counted('<a href="/lamps">Lamps</a>')).not.toEqual(await counted('Lamps'));
});
