/** What a performance rule counted against a page and is no weight of its own, each beside the case it must not hide */
import { describe, expect, it } from 'vitest';
import type { AssetInfo, AuditContext } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { cssFileSizeRule } from './css-file-size.js';
import { legacyJavascriptRule } from './legacy-javascript.js';

const PAGE = 'https://shop.test/';
const run = (rule: { run: (context: AuditContext) => unknown }, html: string, extra: Partial<AuditContext> = {}) =>
  rule.run(createTestContext(html, { url: PAGE, ...extra })) as Awaited<ReturnType<typeof cssFileSizeRule.run>>;
const asset = (url: string, resourceType: string, headers: Record<string, string> = {}): AssetInfo =>
  ({ url, resourceType, statusCode: 200, headers, redirectChain: [], redirectLoop: false }) as AssetInfo;

describe('perf-css-file-size', () => {
  const css = (name: string, rest = '') => `<link rel="stylesheet" href="/${name}" ${rest}>`;
  const FOUR = ['a', 'b', 'c', 'd'].map((name) => css(`${name}.css`)).join('');

  it('leaves out print styles, disabled links and fonts', () => {
    const { status, message } = run(cssFileSizeRule, FOUR + css('p.css', 'media="print"') + css('q.css', 'disabled') + css('e.woff2') + css('f.woff2'));
    expect(status).toBe('warn');
    expect(message).toContain('4 external CSS files');
    expect(message).toContain('2 font files are also linked as a stylesheet');
  });

  it('counts a style that a script turns on for the screen', () => {
    const late = (name: string) => css(name, `media="print" onload="this.media='all'"`);
    expect(run(cssFileSizeRule, FOUR + late('e.css') + late('f.css') + late('g.css')).status).toBe('fail');
  });
});

describe('perf-legacy-javascript', () => {
  it.each([
    ['a module named polyfills', '<script src="polyfills-A1B2.js" type="module"></script>', 'pass'],
    ['Angular\'s polyfills file', '<app-root ng-version="17"></app-root><script src="polyfills.a1b2.js" defer></script>', 'pass'],
    ['a polyfills bundle anywhere else', '<script src="/static/polyfills.a1b2.js"></script>', 'warn'],
    ['core-js as a module', '<script src="/core-js/3/bundle.js" type="module"></script>', 'warn'],
  ])('%s', (_, html, status) => {
    expect(run(legacyJavascriptRule, html).status).toBe(status);
  });
});
