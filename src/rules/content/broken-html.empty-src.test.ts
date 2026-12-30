/** An image with an empty src is not one without */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { brokenHtmlRule } from './broken-html.js';
describe('content-broken-html', () => {
  it('says which images have no src and which an empty one', async () => {
    const result = await brokenHtmlRule.run(createTestContext('<html><body><img alt="a"><img src="" alt="b"><img src="" alt="c"></body></html>'));
    expect(JSON.stringify(result.details)).toContain('1 image without src attribute, 2 images with an empty src attribute');
  });
});
