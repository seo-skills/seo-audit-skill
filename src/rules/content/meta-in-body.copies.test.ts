import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { metaInBodyRule } from './meta-in-body.js';

const HEAD = '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="msvalidate.01" content="AbC1"><link rel="icon" href="/favicon.ico">';
const run = (body: string) => metaInBodyRule.run(createTestContext(`<!doctype html><html><head><title>Shop</title>${HEAD}</head><body><p>Hello</p>${body}</body></html>`));

describe('content-meta-in-body', () => {
  it('asks to delete copies of what <head> has, and says nothing is lost', async () => {
    const result = await run('<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="msvalidate.01" content="AbC1"><link rel="shortcut icon" href="https://example.com/favicon.ico">');
    expect(result.status).toBe('warn');
    expect(result.message).toBe('3 meta elements and 1 icon link in the document body repeat ones <head> already has');
    expect(result.details?.recommendation).toContain('Delete');
    expect(result.details?.issues).toHaveLength(4);
  });

  it.each([
    ['content of its own', '<meta name="msvalidate.01" content="Other">'],
    ['content in another case, which a token is not the same in', '<meta name="msvalidate.01" content="abc1">'],
    ['no twin in <head>', '<meta name="description" content="Kettles and pans">'],
    ['one copy and one of its own', '<meta charset="utf-8"><meta name="description" content="Kettles and pans">'],
    ['another icon', '<link rel="icon" href="/other.ico">'],
  ])('fails on an element with %s', async (_, body) => {
    const result = await run(body);
    expect(result.status).toBe('fail');
    expect(result.details?.recommendation).toContain('Move');
  });
});
