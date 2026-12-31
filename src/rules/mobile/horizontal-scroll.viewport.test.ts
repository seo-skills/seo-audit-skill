import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { horizontalScrollRule } from './horizontal-scroll.js';

const run = async (viewport: string | null) =>
  horizontalScrollRule.run(
    createTestContext(`<html><head>${viewport === null ? '' : `<meta name="viewport" content="${viewport}">`}</head><body><div style="width:900px">Wide</div></body></html>`)
  );

describe('mobile-horizontal-scroll and the viewport tag', () => {
  it.each([null, 'width=1024', ''])('leaves a page a phone zooms out to the viewport rules: %s', async (viewport) => {
    expect(await run(viewport)).toMatchObject({ status: 'not-measured', message: expect.stringContaining('core-viewport-present') });
  });

  it.each(['width=device-width', 'initial-scale=1', 'WIDTH=DEVICE-WIDTH, INITIAL-SCALE=1'])('warns on a page laid out as wide as the screen: %s', async (viewport) => {
    expect((await run(viewport)).status).toBe('warn');
  });
});
