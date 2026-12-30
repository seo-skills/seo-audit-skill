/** The replacement character a manual shows, and where a corrupted text is cut for its sample */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { mojibakeRule } from './mojibake.js';
const run = (body: string) => mojibakeRule.run(createTestContext(`<html><head><meta charset="utf-8"></head><body>${body}</body></html>`));

describe('content-mojibake', () => {
  it('does not report the sign beside words about it', async () => {
    expect((await run('<p>Invalid bytes become the replacement character (\uFFFD) in the string.</p>')).status).toBe('pass');
    expect((await run('<p>Our caf\uFFFD opens at nine.</p>')).status).not.toBe('pass');
    expect((await run('<p>Opening hours \uFFFD nine to five.</p>')).status).not.toBe('pass');
  });

  it('shows the corrupted part of a long text', async () => {
    const result = await run(`<p>${'A sentence that is fine. '.repeat(20)}Our caf\u00C3\u00A9 is open.</p>`);
    expect(JSON.stringify(result.details)).toContain('caf\u00C3\u00A9');
  });

  it('says where a teaser was cut inside a letter', async () => {
    const result = await run('<p>Yeni sezonun en g\uFFFD...</p>');
    expect(result.details?.recommendation).toContain('after a whole letter');
  });
});
