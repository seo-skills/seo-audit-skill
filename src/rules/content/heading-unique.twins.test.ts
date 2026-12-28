import { describe, expect, it } from 'vitest';
import type { AuditContext, AuditRule } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { contentUniqueRule } from './heading-unique.js';

const run = async (rule: AuditRule, body: string, extra: Partial<AuditContext> = {}, head = '') =>
  rule.run(createTestContext(`<html lang="en"><head>${head}</head><body>${body}</body></html>`, extra));

describe('content-heading-unique, a heading each visitor meets once', () => {
  const CSS = '<style>@media only screen and (max-width:768px){.a1{display:none;}} .b1{display:none;} @media only screen and (max-width:768px){.b1{display:block;}} .c1{color:red}</style>';
  const copy = (name: string) => `<div class="${name}"><h3>Phone support</h3></div>`;

  it("pairs a block the page's own CSS shows on wide screens with the one it shows on narrow ones", async () => {
    const result = await run(contentUniqueRule, `<h1>Plans</h1>${copy('a1')}${copy('b1')}`, {}, CSS);
    expect(result).toMatchObject({ status: 'pass', details: { uniqueHeadings: 2 } });
  });

  it('still finds two copies that some screen shows together', async () => {
    for (const both of [copy('a1') + copy('a1'), copy('a1') + copy('c1'), copy('b1') + copy('c1'), copy('a1') + copy('b1') + copy('c1'), copy('a1') + copy('b1') + copy('b1')]) {
      expect((await run(contentUniqueRule, `<h1>Plans</h1>${both}`, {}, CSS)).status, both).toBe('warn');
    }
  });

  it('leaves out a heading hidden from the screen and from screen readers', async () => {
    const hidden = '<h2 class="sr-only m-0"><span aria-hidden="true">Contact fields</span></h2>';
    expect((await run(contentUniqueRule, `<h1>Contact fields</h1>${hidden}`)).status).toBe('pass');
  });

  it('still counts one that either of them meets', async () => {
    for (const met of ['<h2 class="sr-only">Contact fields</h2>', '<h2><span aria-hidden="true">Contact fields</span></h2>']) {
      expect((await run(contentUniqueRule, `<h1>Contact fields</h1>${met}`)).status, met).toBe('warn');
    }
  });
});
