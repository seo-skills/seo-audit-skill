/** What may stand before a DOCTYPE */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { missingDoctypeRule } from './missing-doctype.js';
const run = (start: string) => missingDoctypeRule.run(createTestContext(`${start}<html><body></body></html>`));

describe('htmlval-missing-doctype', () => {
  it('allows comments and white space before it', async () => {
    expect((await run('\uFEFF<!-- served by web1 -->\n<!-- cached -->\n<!DOCTYPE html>')).status).toBe('pass');
  });

  it('still reports one that is missing, or in a comment', async () => {
    expect((await run('<!-- served by web1 -->')).status).toBe('fail');
    expect((await run('<!-- <!DOCTYPE html> -->')).status).toBe('fail');
  });
});
