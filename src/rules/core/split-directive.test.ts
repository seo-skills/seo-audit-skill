import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { robotsMetaRule } from './robots-meta.js';

const run = (content: string, headers = {}) =>
  robotsMetaRule.run(createTestContext(`<html><head><meta name="robots" content="${content}"></head><body></body></html>`, { headers }));

describe('core-robots-meta: a directive written as two words', () => {
  it('warns that "no index, no follow" does nothing', async () => {
    const result = await run('no index, no follow');
    expect(result.status).toBe('warn');
    expect(result.message).toContain('"no index", "no follow"');
    expect(result.message).toContain('write noindex, nofollow');
  });

  it('reads the header too, behind a crawler name', async () => {
    expect((await run('index', { 'x-robots-tag': 'googlebot: no-index' })).message).toContain('"no-index"');
  });

  it('still reports a working noindex as one, and passes ordinary values', async () => {
    expect((await run('noindex, nofollow')).message).toContain('Restrictive');
    expect((await run('index, follow, max-image-preview:large')).status).toBe('pass');
  });
});
