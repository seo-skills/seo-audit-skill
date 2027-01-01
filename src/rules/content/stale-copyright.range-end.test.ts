/** A range that ends today */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { staleCopyrightRule } from './stale-copyright.js';
const run = (footer: string) => staleCopyrightRule.run(createTestContext(`<html><body><footer>${footer}</footer></body></html>`));

describe('content-stale-copyright', () => {
  it.each(['© 2018-present Example', '© 2018 – Today Example', '© 2018 - günümüz Örnek'])('takes "%s" for this year', async (text) => {
    expect((await run(text)).status).toBe('pass');
  });

  it('still reports an old year, and a word that only starts so', async () => {
    expect((await run('© 2018 Example')).status).toBe('warn');
    expect((await run('© 2018 - Presentation Ltd')).status).toBe('warn');
  });
});
