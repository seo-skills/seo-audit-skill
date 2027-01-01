/** A title that says no more than the logo */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { titleSameAsH1Rule } from './title-same-as-h1.js';
describe('content-title-same-as-h1', () => {
  it('names the H1 with the subject the title lacks', async () => {
    const result = await titleSameAsH1Rule.run(createTestContext('<html><head><title>Example Shop</title></head><body><h1>Example Shop</h1><h1>Red shoes</h1></body></html>', { url: 'https://example.com/red' }));
    expect(result.status).toBe('warn');
    expect(result.details).toMatchObject({ otherH1: 'Red shoes', recommendation: expect.stringMatching(/^Add what the page is about to the title/) });
  });
});
