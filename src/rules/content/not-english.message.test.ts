import { describe, expect, it } from 'vitest';
import type { AuditContext, AuditRule } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { keywordStuffingRule } from './keyword-stuffing.js';
import { readingLevelRule } from './reading-level.js';

const page = (rule: AuditRule, lang: string) =>
  rule.run(createTestContext(`<html${lang}><body><p>${'Müşteri değeri için çözüm. '.repeat(60)}</p></body></html>`) as AuditContext);

describe.each([
  ['content-reading-level', readingLevelRule],
  ['content-keyword-stuffing', keywordStuffingRule],
])('%s', (_, rule) => {
  it('does not say that a page is not in English beside its lang="en"', async () => {
    const result = await page(rule, ' lang="en"');
    expect(result.status).toBe('not-measured');
    expect(result.message).toMatch(/the text of this page does not read as English, though it declares lang="en"$/);
  });

  it('names another declared language', async () => {
    expect((await page(rule, ' lang="tr"')).message).toMatch(/this page is not in English \(lang="tr"\)$/);
    expect((await page(rule, '')).message).toMatch(/the text of this page does not read as English$/);
  });
});
