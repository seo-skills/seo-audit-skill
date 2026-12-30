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
