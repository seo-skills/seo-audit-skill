import { expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { baseUrlRule } from './base-url.js';

const run = (head: string) => baseUrlRule.run(createTestContext(`<html><head>${head}</head><body></body></html>`));

it('accepts a <base> that sets the target alone', async () => {
  const result = await run('<base target="_blank">');
  expect(result.status).toBe('pass');
  expect(result.message).toContain('target="_blank"');
});

it('still fails an empty href, a broken one and a bare <base>, and warns on two', async () => {
  for (const head of ['<base href="" target="_blank">', '<base href="http://">', '<base>']) expect((await run(head)).status).toBe('fail');
  expect((await run('<base target="_blank"><base href="https://example.com/">')).status).toBe('warn');
});
