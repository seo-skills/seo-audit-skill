import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { mojibakeRule } from './mojibake.js';

const run = (body: string) => mojibakeRule.run(createTestContext(`<html><body>${body}</body></html>`));

describe('content-mojibake samples', () => {
  it('names a text that stands on the page twice once', async () => {
    const result = await run('<p>Saint AndrÃ©</p><ul><li>Saint AndrÃ©</li></ul>');
    expect(result.status).toBe('fail');
    expect(result.details?.samples).toEqual(['Saint AndrÃ©']);
    expect(result.message).toContain('1 sample)');
  });

  it('names two texts, and one in a list of choices', async () => {
    expect((await run('<p>Saint AndrÃ©</p><p>CafÃ© Noir</p>')).details?.samples).toHaveLength(2);
    expect((await run('<select><option>Saint AndrÃ©</option></select>')).status).toBe('fail');
  });
});
