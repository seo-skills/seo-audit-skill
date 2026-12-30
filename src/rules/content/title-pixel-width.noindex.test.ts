/** A page no search result shows has no title to cut */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { titlePixelWidthRule } from './title-pixel-width.js';
const run = (robots: string) =>
  titlePixelWidthRule.run(createTestContext(`<html><head><title>${'A very wide title '.repeat(8)}</title><meta name="robots" content="${robots}"></head><body></body></html>`));

describe('content-title-pixel-width', () => {
  it('does not judge a noindex page', async () => {
    expect(await run('noindex')).toMatchObject({ reason: 'not-applicable' });
    expect((await run('index')).status).toMatch(/warn|fail/);
  });
});
