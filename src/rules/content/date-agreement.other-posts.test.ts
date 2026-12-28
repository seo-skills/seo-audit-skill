import { describe, expect, it } from 'vitest';
import type { AuditContext, AuditRule } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { dateAgreementRule } from './date-agreement.js';

const run = async (rule: AuditRule, body: string, extra: Partial<AuditContext> = {}, head = '') =>
  rule.run(createTestContext(`<html lang="en"><head>${head}</head><body>${body}</body></html>`, extra));

describe('content-date-agreement, the dates of other posts', () => {
  const LD = '<script type="application/ld+json">{"@type":"BlogPosting","datePublished":"2026-05-08"}</script>';
  const more = '<section><h2>More posts</h2><a href="/b"><p>Older</p><time datetime="2024-05-02">May 2024</time></a><div><h3>Oldest</h3><time datetime="2023-05-02">2023</time></div></section>';

  it('are not the date of this one, inside its <article> too', async () => {
    const own = 'Last updated <time datetime="2026-05-08">May 8, 2026</time>';
    expect((await run(dateAgreementRule, `<article><header><h1>Codes</h1><p>${own}</p></header><p>Text.</p>${more}</article>`, {}, LD)).status).toBe('pass');
  });

  it('still finds a page whose own date is another year', async () => {
    const result = await run(dateAgreementRule, `<article><header><h1>Codes</h1><p><time datetime="2021-05-08">2021</time></p></header>${more}</article>`, {}, LD);
    expect(result).toMatchObject({ status: 'warn', message: 'schema datePublished 2026 is not among visible time years 2021' });
  });

  it('still reads every date of a page without an H1', async () => {
    expect((await run(dateAgreementRule, '<h2>Codes</h2><time datetime="2021-05-08">2021</time>', {}, LD)).status).toBe('warn');
  });
});
