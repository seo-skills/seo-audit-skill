import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { h1PresentRule } from './h1-present.js';

const run = (html: string) => h1PresentRule.run(createTestContext(html));

describe('core-h1-present reads a heading that is a logo', () => {
  it('takes the alt of its image as its text (smashingmagazine.com)', async () => {
    const result = await run(
      '<h1 class="logo"><a href="/" title="Back to the homepage"><picture><source srcset="/images/logo.svg"><img src="/images/logo/logo.svg" alt="Smashing Magazine"></picture></a></h1>'
    );
    expect(result.status).toBe('pass');
    expect(result.details?.text).toBe('Smashing Magazine');
  });

  it('still fails an image without alt text', async () => {
    expect((await run('<h1><a href="/"><img src="/logo.svg" alt=" "></a></h1>')).status).toBe('fail');
    expect((await run('<h1><img src="/logo.svg"></h1>')).status).toBe('fail');
  });
});
