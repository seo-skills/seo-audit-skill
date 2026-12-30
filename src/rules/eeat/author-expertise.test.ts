import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { authorExpertiseRule } from './author-expertise.js';

const TEXT = `<p>${'We measured this for a year and write down what we found. '.repeat(20)}</p>`;
const run = (body: string, head = '') =>
  authorExpertiseRule.run(
    createTestContext(`<html><head><meta property="og:type" content="article"><meta property="article:published_time" content="2026-01-02">${head}</head><body><main><h1>Title</h1>${body}${TEXT}</main></body></html>`, { url: 'https://www.sample.org/blog/post' })
  );

describe('eeat-author-expertise: who is the author', () => {
  it.each([
    ['the agency that built the site', '', '<meta name="author" content="studio.test">'],
    ['its designer', '', '<meta name="author" content="Studio Ltd"><meta name="designer" content="Studio Ltd">'],
    ['a sentence about the company', '', '<meta name="author" content="One of the oldest companies of the country, with many firms in it">'],
    ['a label', '<div class="gutter-author">Press Release</div>', ''],
    ['the publisher with its full name', '', '<meta name="author" content="SÁMPLE – The Foundation of Samples">'],
    ['the publisher\'s blog', '', '<meta name="author" content="Sample Blog">'],
    ['the authors of other posts', '<ul><li><h3><a href="/blog/a">A</a></h3><span class="author">Ada Lovelace</span></li><li><h3><a href="/blog/b">B</a></h3><span class="author">Grace Hopper</span></li></ul>', ''],
  ])('does not ask %s for credentials', async (_, body, head) => {
    expect((await run(body, head)).reason).toBe('not-applicable');
  });

  it('reads a job title in the author\'s box', async () => {
    expect((await run('<div class="author-box"><h5>Ada Lovelace</h5><span>Sr. QA Engineer</span></div>')).status).toBe('pass');
  });

  it.each([
    ['a byline', '<div class="byline">By Ada Lovelace</div>', ''],
    ['a meta author', '', '<meta name="author" content="Ada Lovelace">'],
  ])('still asks a person named in %s', async (_, body, head) => {
    expect((await run(body, head)).status).toBe('warn');
  });
});
