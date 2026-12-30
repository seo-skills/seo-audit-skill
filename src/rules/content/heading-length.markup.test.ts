/** A heading is as long as its words, not as its code */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { contentLengthRule } from './heading-length.js';
const run = (body: string) => contentLengthRule.run(createTestContext(`<html><body><main>${body}</main></body></html>`));

describe('content-heading-length', () => {
  it('does not count the style sheet of an icon', async () => {
    expect((await run(`<h1><svg><style>.icon-rect { fill: #14315b; } .icon-path { fill: #ffffff; stroke: none; }</style></svg>Object detection without deep knowledge</h1>`)).status).toBe('pass');
  });

  it('does not measure a heading a script has yet to write or copy out', async () => {
    const long = 'a heading that goes on and on well past the length at which a reader still takes it in';
    expect((await run(`<h1>Guide to object detection</h1><template><h2>${long}</h2></template><h2>{{ product.translations.current.title_of_the_product_page | escape }} by example</h2>`)).status).toBe('pass');
    expect((await run(`<h1>Guide to object detection</h1><h2>${long}</h2>`)).status).toBe('warn');
  });
});
