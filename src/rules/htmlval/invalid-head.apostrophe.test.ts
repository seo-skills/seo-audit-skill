/** An apostrophe inside a value ends it, as in a browser, and opens no other */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { invalidHeadRule } from './invalid-head.js';
const run = (after: string) =>
  invalidHeadRule.run(createTestContext(`<!doctype html><html><head><meta property='og:site_name' content='Shop | Joe's' /><!-- <i class="icon"></i> -->${after}<title>Joe's</title></head><body><p>It's fine</p></body></html>`));

describe('htmlval-invalid-head', () => {
  it('reads the comment after such a value as a comment', async () => {
    expect((await run('')).status).toBe('pass');
    expect((await run('<div>Banner</div>')).status).not.toBe('pass');
  });
});
