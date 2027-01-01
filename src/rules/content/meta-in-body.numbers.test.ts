/** 1 and 1.0 are one value */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { metaInBodyRule } from './meta-in-body.js';
const run = (scale: string) =>
  metaInBodyRule.run(createTestContext(`<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><p>Text</p><meta name="viewport" content="width=device-width, initial-scale=${scale}"></body></html>`));

describe('content-meta-in-body', () => {
  it('takes a viewport written with 1 for a copy of the one with 1.0', async () => {
    expect((await run('1')).status).toBe('warn');
    expect((await run('10')).status).toBe('fail');
  });

  it('counts meta elements and icon links apart', async () => {
    const body = (html: string, head = '') => metaInBodyRule.run(createTestContext(`<html><head>${head}</head><body><p>Text</p>${html}</body></html>`));
    const metas = '<meta name="author" content="Ada Bell"><meta name="theme-color" content="#fff">';
    const icon = '<link rel="icon" href="/icon.png">';
    expect((await body(metas + icon)).message).toBe('Found 2 meta elements and 1 icon link incorrectly placed in document body');
    expect((await body(metas)).message).toBe('Found 2 meta elements incorrectly placed in document body');
    expect((await body(icon)).message).toBe('Found 1 icon link incorrectly placed in document body');
    expect((await body(metas + icon, metas + icon)).message).toBe('2 meta elements and 1 icon link in the document body repeat ones <head> already has');
  });
});
