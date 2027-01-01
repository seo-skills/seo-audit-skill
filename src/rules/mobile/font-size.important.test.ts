import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { fontSizeRule } from './font-size.js';

const run = async (css: string, style: string) =>
  fontSizeRule.run(
    createTestContext(`<html><head><style>${css}</style></head><body><p>${'Text to read. '.repeat(20)}</p><p class="medium" style="${style}">A line of its own</p></body></html>`)
  );

describe('mobile-font-size and !important', () => {
  it.each([
    ['figures', '.medium{font-size:16px !important}'],
    ['a variable', '.medium{color:red;font-size:var(--medium)!important;}'],
  ])("takes the size of the page's own CSS over the inline one, in %s", async (_, css) => {
    expect((await run(css, 'font-size:0.65rem')).status).toBe('not-measured');
  });

  it.each([
    ['the CSS size is small too', '.medium{font-size:10px!important}', 'font-size:11px', '10px'],
    ['the inline size is !important', '.medium{font-size:16px!important}', 'font-size:9px !important', '9px'],
    ['the CSS size is not !important', '.medium{font-size:16px}', 'font-size:9px', '9px'],
    ['another property is !important', '.medium{font-size:16px;color:red!important}', 'font-size:9px', '9px'],
  ])('still counts small text where %s', async (_, css, style, value) => {
    expect(await run(css, style)).toMatchObject({ status: 'warn', details: { issues: [{ value }] } });
  });
});
