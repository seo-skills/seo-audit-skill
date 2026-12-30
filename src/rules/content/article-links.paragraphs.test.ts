/** Links around an article are no links of its text, and its readers' comments no words of it */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { articleLinksRule } from './article-links.js';
const words = (count: number): string => Array.from({ length: count }, (_, at) => `word${at % 40}`).join(' ');
const links = (count: number, at = ''): string => Array.from({ length: count }, (_, n) => `<a href="/${at}${n}">Page ${n}</a>`).join(' ');
const run = (body: string) =>
  articleLinksRule.run(createTestContext(`<html><body><main><article><h1>Guide</h1>${body}</article></main></body></html>`, { url: 'https://example.com/blog/guide' }));

describe('content-article-links', () => {
  it('does not count tags and share buttons beside the paragraphs', async () => {
    const result = await run(`<p>${words(200)} ${links(2, 'in')}</p><div>${links(30)}</div>`);
    expect(result.status).toBe('pass');
    expect(result.details).toMatchObject({ paragraphLinks: 2 });
  });

  it('still reports paragraphs full of links', async () => {
    const result = await run(`<p>${words(120)} ${links(30)}</p>`);
    expect(result.status).toBe('warn');
    expect(result.message).toContain('in the paragraphs');
  });

  it('does not ask the writer to link the words of the comments', async () => {
    const result = await run(`<p>${words(110)} ${links(1)}</p><ol class="comment-list"><li>${words(1500)}</li></ol>`);
    expect(result.status).toBe('pass');
    expect(result.details).toMatchObject({ commentWords: 1500 });
  });
});
