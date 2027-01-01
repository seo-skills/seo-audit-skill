/** Lorem ipsum as a subject, and as filler */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { loremIpsumRule } from './lorem-ipsum.js';
const run = (body: string) => loremIpsumRule.run(createTestContext(`<html><body>${body}</body></html>`));

describe('htmlval-lorem-ipsum', () => {
  it.each([
    '<p>Our plugin writes lorem ipsum for your drafts, so you can start with the design.</p>',
    '<a href="/tag/lorem-ipsum">Lorem ipsum</a>',
    '<div class="comment-author"><p>Lorem Ipsum</p></div>',
  ])('passes %s', async (body) => {
    expect((await run(body)).status).toBe('pass');
  });

  it.each(['<p>Lorem ipsum dolor sit amet</p>', '<h2>Lorem ipsum</h2>', '<p>Lorem Ipsum is simply dummy text of the printing industry.</p>'])('still reports %s', async (body) => {
    expect((await run(body)).status).not.toBe('pass');
  });
});
