import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { horizontalScrollRule } from './horizontal-scroll.js';

const run = async (viewport: string | null) =>
  horizontalScrollRule.run(
    createTestContext(`<html><head>${viewport === null ? '' : `<meta name="viewport" content="${viewport}">`}</head><body><div style="width:900px">Wide</div></body></html>`)
  );

describe('mobile-horizontal-scroll and the viewport tag', () => {
  it.each([
    [null, 'core-viewport-present reports it'],
    ['', 'core-viewport-present reports it'],
    ['width=1024', 'mobile-viewport-width reports it'],
  ])('leaves a page a phone zooms out to the viewport rule that reports it: %s', async (viewport, rule) => {
    expect(await run(viewport)).toMatchObject({ status: 'not-measured', message: expect.stringContaining(rule) });
  });

  it.each(['user-scalable=no', 'minimum-scale=1'])('names no rule where none reports the tag: %s', async (viewport) => {
    const { status, message } = await run(viewport);
    expect(status).toBe('not-measured');
    expect(message).toContain(`a viewport tag that sets no width, "${viewport}"`);
    expect(message).not.toMatch(/reports? it|no viewport/);
  });

  it.each(['width=device-width', 'initial-scale=1', 'WIDTH=DEVICE-WIDTH, INITIAL-SCALE=1'])('warns on a page laid out as wide as the screen: %s', async (viewport) => {
    expect((await run(viewport)).status).toBe('warn');
  });
});
