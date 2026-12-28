import { describe, expect, it } from 'vitest';
import type { AuditContext, AuditRule } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { textHtmlRatioRule } from './text-html-ratio.js';

const run = async (rule: AuditRule, body: string, extra: Partial<AuditContext> = {}, head = '') =>
  rule.run(createTestContext(`<html lang="en"><head>${head}</head><body>${body}</body></html>`, extra));

describe('content-text-html-ratio', () => {
  it('calls the characters it counts characters', async () => {
    const result = await run(textHtmlRatioRule, `<p>${'ş'.repeat(100)}</p>`);
    expect(result.message).toMatch(/\(100 characters of text \/ \d+ of HTML\)$/);
    expect(result.message).not.toContain('bytes');
    expect(result.details).toMatchObject({ textLength: 100 });
  });
});
