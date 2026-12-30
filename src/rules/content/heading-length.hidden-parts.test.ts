import { describe, expect, it } from 'vitest';
import type { AuditContext, AuditRule } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { contentLengthRule } from './heading-length.js';

const run = async (rule: AuditRule, body: string, extra: Partial<AuditContext> = {}, head = '') =>
  rule.run(createTestContext(`<html lang="en"><head>${head}</head><body>${body}</body></html>`, extra));

describe('content-heading-length, the characters a reader sees', () => {
  const SEVENTY = 'a'.repeat(34) + ' ' + 'b'.repeat(35);

  it('counts neither the mark of an anchor link nor the line breaks of the source', async () => {
    expect((await run(contentLengthRule, `<h2>${SEVENTY}<a href="#x"><span aria-hidden="true">#</span></a></h2>`)).status).toBe('pass');
    expect((await run(contentLengthRule, `<h2>${SEVENTY.replace(' ', '\n      ')}</h2>`)).status).toBe('pass');
  });

  it('still finds a long heading, and one drawn in aria-hidden letters', async () => {
    expect(await run(contentLengthRule, `<h2>${SEVENTY}c<span aria-hidden="true">#</span></h2>`)).toMatchObject({ status: 'warn', details: { issues: [{ length: 71 }] } });
    const letters = [...`${SEVENTY}c`].map((letter) => `<span aria-hidden="true">${letter}</span>`).join('');
    expect((await run(contentLengthRule, `<h1 aria-label="Title">${letters}</h1>`)).status).toBe('warn');
  });
});
