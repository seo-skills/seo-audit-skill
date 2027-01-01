/** What may stand before a DOCTYPE */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { missingDoctypeRule } from './missing-doctype.js';
const run = (start: string) => missingDoctypeRule.run(createTestContext(`${start}<html><body></body></html>`));

describe('htmlval-missing-doctype', () => {
  it('allows comments and white space before it', async () => {
    expect((await run('\uFEFF<!-- served by web1 -->\n<!-- cached -->\n<!DOCTYPE html>')).status).toBe('pass');
  });

  it('still reports one that is missing, or in a comment', async () => {
    expect((await run('<!-- served by web1 -->')).status).toBe('fail');
    expect((await run('<!-- <!DOCTYPE html> -->')).status).toBe('fail');
  });

  it('reads an XML declaration as the comment it is to the HTML parser', async () => {
    expect((await run('<?xml version="1.0" encoding="utf-8"?>\n<!-- cached -->\n<!DOCTYPE html>')).status).toBe('pass');
    expect((await run('<?xml version="1.0"?>')).status).toBe('fail');
    expect((await run('<?xml version="1.0"')).status).toBe('fail');
  });

  it('asks to clear the way for one that stands behind something else, not to add one', async () => {
    for (const before of ['<div class="bar">Sale</div>\n', 'Notice: undefined index\n', '<!-- <!DOCTYPE html> --><p>x</p>']) {
      const result = await run(`${before}<!DOCTYPE html>`);
      expect(result.status, before).toBe('fail');
      expect(result.message, before).toMatch(/is not the first thing in the document/);
      expect(result.details?.recommendation, before).toMatch(/^Remove what stands before/);
    }
  });

  it('asks to add one where the only other is not the page\'s own', async () => {
    for (const html of ['<p>x</p><!-- <!DOCTYPE html> -->', '<script>document.write("<!DOCTYPE html>");</script>', '<iframe srcdoc="<!DOCTYPE html><p>x</p>"></iframe>', '<html><body><!DOCTYPE html>']) {
      expect((await run(html)).message, html).toMatch(/^Missing DOCTYPE declaration\. Add/);
    }
  });
});
