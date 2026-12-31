/**
 * Pages whose length says nothing, and the pages a length is compared with.
 */
import { describe, expect, it } from 'vitest';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import { pageKindFrom } from './page-kind.js';
import { thinVsSiteRule } from './thin-vs-site.js';
import { wordCountRule } from './word-count.js';

const prose = (count: number): string => Array.from({ length: count }, (_, i) => `word${i}`).join(' ');
const page = (url: string, count: number) => ({ url, html: `<html lang="en"><body><main><h1>H</h1><p>${prose(count)}</p></main></body></html>` });

describe('forms for a lost password or an activation mail', () => {
  it.each(['lost-password', 'forgot-password', 'reset-password', 'resend-activation'])('/%s is not asked for more text', async (path) => {
    const url = `https://example.com/tr/${path}?next=%2Fpay`;
    expect((await wordCountRule.run(createTestContext(page(url, 25).html, { url }))).status).toBe('not-measured');
    const { contexts } = await createTestSite([page(url, 25), ...[1, 2, 3, 4].map((n) => page(`https://example.com/p${n}`, 400))]);
    expect((await thinVsSiteRule.run(contexts.get(url)!)).status).toBe('pass');
  });

  it('still judges an article about them', async () => {
    const url = 'https://example.com/how-to-reset-password-of-a-router';
    expect((await wordCountRule.run(createTestContext(page(url, 25).html, { url }))).status).toBe('fail');
  });
});

describe('a sign-in page the visitor is sent to', () => {
  const verdict = async (path: string) => {
    const url = `https://example.com${path}`;
    const { contexts } = await createTestSite([page(url, 25), ...[1, 2, 3, 4].map((n) => page(`https://example.com/p${n}`, 400))]);
    return thinVsSiteRule.run(contexts.get(url)!);
  };

  it.each(['/auth/', '/en/auth', '/cart'])('is not held to the length of the other pages: %s', async (path) => {
    expect(await verdict(path)).toMatchObject({ status: 'pass', message: expect.stringContaining('is not compared') });
  });

  it.each(['/auth-explained', '/authors-we-like'])('still judges a text: %s', async (path) => {
    expect((await verdict(path)).status).toBe('warn');
  });
});

describe('the empty shell of an application', () => {
  const run = (body: string) => wordCountRule.run(createTestContext(`<html><body>${body}</body></html>`, { url: 'https://example.com/plans' }));
  const SCRIPT = '<script type="module" src="/assets/index.js"></script>';

  it('is not called thin without a render', async () => {
    const result = await run(`<noscript>You need to enable JavaScript to run this app.</noscript><div id="root"></div>${SCRIPT}`);
    expect(result).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
  });

  it('is one only with a script to fill it and nothing of the page in it', async () => {
    expect((await run('<div id="root"></div>')).status).toBe('fail');
    expect((await run(`<h1>Plans</h1>${SCRIPT}`)).status).toBe('fail');
    expect((await run(`<a href="/">Two words</a>${SCRIPT}`)).status).toBe('fail');
    // The core rules call these a shell too, whatever the root is called or says while it loads
    expect((await run(SCRIPT)).status).toBe('not-measured');
    expect((await run(`<div id="root">Loading plans</div>${SCRIPT}`)).status).toBe('not-measured');
  });
});

describe('content-thin-vs-site in a crawl of several hosts', () => {
  const blog = [1, 2, 3, 4, 5].map((n) => page(`https://example.com/blog/post-${n}`, 3000));
  const help = [1, 2, 3, 4].map((n) => page(`https://help.example.com/blog/guide-${n}`, 600));
  const verdict = async (pages: ReturnType<typeof page>[], url: string) => thinVsSiteRule.run((await createTestSite(pages)).contexts.get(url)!);

  it('holds a page to the pages of its own host', async () => {
    const pages = [...blog, ...help, page('https://help.example.com/blog/short', 72)];
    expect((await verdict(pages, help[0].url)).status).toBe('pass');
    const short = await verdict(pages, 'https://help.example.com/blog/short');
    expect(short.status).toBe('warn');
    expect(short.details).toMatchObject({ median: 601 });
  });

  it('compares nothing with pages that are hardly longer than a line', async () => {
    const topics = [1, 2, 3, 4, 5].map((n) => page(`https://forum.example.com/c/topic-${n}`, 15));
    const result = await verdict([...topics, page('https://forum.example.com/c/new', 5)], 'https://forum.example.com/c/new');
    expect(result).toMatchObject({ status: 'pass', details: { median: 16 } });
  });

  it('names the host, and compares nothing where it has too few pages', async () => {
    const few = await verdict([...blog, page('https://help.example.com/news/one', 72)], 'https://help.example.com/news/one');
    expect(few.status).toBe('pass');
    expect(few.message).toBe('Fewer than 4 article pages of help.example.com to compare');
  });

  it('takes no kind from an address under /docs/', () => {
    expect(pageKindFrom([], 'https://dev.example.com/docs/theme/blog')).toBe('other');
    expect(pageKindFrom([], 'https://dev.example.com/tr/docs/api/products')).toBe('other');
    expect(pageKindFrom([], 'https://example.com/blog/docs')).toBe('article');
    expect(pageKindFrom(['Article'], 'https://dev.example.com/docs/theme/blog')).toBe('article');
  });
});
