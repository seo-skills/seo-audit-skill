/** What React sends last counts where a script puts it: text in the page, a footer in the footer */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { wordCountRule } from './word-count.js';

const words = (count: number): string => Array.from({ length: count }, (_, at) => `word${at}`).join(' ');
const run = (main: string, footer: string, streamed: string) =>
  wordCountRule.run(
    createTestContext(
      `<html><body><main><h1>Guide</h1>${main}</main><footer>${footer}</footer><div hidden id="S:0">${streamed}</div><script>$RC("B:0","S:0")</script></body></html>`,
      { url: 'https://example.com/guide' }
    )
  );
const PLACE = '<!--$?--><template id="B:0"></template><!--/$-->';

describe('content-word-count', () => {
  it('does not count a footer that is streamed in', async () => {
    const result = await run(`<p>${words(120)}</p>`, PLACE, `<ul>${'<li>Our offices and how to reach them</li>'.repeat(40)}</ul>`);
    expect(result.status).toBe('warn');
    expect(result.message).toContain('121 words');
  });

  it('counts the text that is', async () => {
    expect((await run(PLACE, '', `<p>${words(400)}</p>`)).status).toBe('pass');
  });
});
