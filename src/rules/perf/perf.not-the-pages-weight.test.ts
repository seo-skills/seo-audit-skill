/** What a performance rule counted against a page and is no weight of its own, each beside the case it must not hide */
import { describe, expect, it } from 'vitest';
import type { AssetInfo, AuditContext } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { assetCachePolicyRule } from './asset-cache-policy.js';
import { cssFileSizeRule } from './css-file-size.js';
import { jsFileSizeRule } from './js-file-size.js';
import { legacyJavascriptRule } from './legacy-javascript.js';
import { minifyCssRule } from './minify-css.js';
import { minifyJsRule } from './minify-js.js';
import { textCompressionRule } from './text-compression.js';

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

describe('perf-minify-js and perf-js-file-size, in a framework\'s page data', () => {
  const COMMENTS = '/* color: #000 */ '.repeat(200);
  const DATA = [
    ['Next.js', `self.__next_f.push([1,"${COMMENTS}"])`],
    ['Remix', `window.__remixContext = {"state":"${COMMENTS}"};`],
    ['Remix, streamed', `__remixContext.r("routes/x","data",["${COMMENTS}"])`],
    ['SvelteKit', `\n{\n__sveltekit_1ab = {base:""};\nimport("/s.js").then(([kit, app]) => { kit.start(app, element, {node_ids:[0,5],data:[{html:"${COMMENTS}"}]}) })}`],
  ];

  it.each(DATA)('reads no comment in the data of %s', (_, script) => {
    expect(run(minifyJsRule, `<script>${script}</script>`).status).toBe('pass');
    expect(run(jsFileSizeRule, `<script>${script}</script>`).details).toMatchObject({ pageDataScriptCount: 1 });
  });

  it('still finds comments in code', () => {
    expect(run(minifyJsRule, `<script>function a(){}${COMMENTS}</script>`).status).toBe('warn');
    expect(run(jsFileSizeRule, `<script>function a(){}${COMMENTS}</script>`).details).toMatchObject({ pageDataScriptCount: 0 });
  });
});

describe('perf-minify-js and perf-minify-css, for external files', () => {
  const file = (url: string) => ({ url, totalBytes: 40_000, unusedBytes: 0, minifiableBytes: 20_000 });
  const judge = (rule: typeof minifyCssRule, kind: 'js' | 'css', ...urls: string[]) =>
    run(rule, '', { assets: [], coverage: { js: [], css: [], [kind]: urls.map(file) } as unknown as AuditContext['coverage'] });

  it('takes a source with no web address for no file', () => {
    expect(judge(minifyJsRule, 'js', 'playground:output').status).toBe('pass');
    expect(judge(minifyJsRule, 'js', 'https://shop.test/a.js').status).toBe('warn');
  });

  it('says when a file is another domain\'s', () => {
    const theirs = judge(minifyCssRule, 'css', 'https://widget.test/w.css');
    expect(theirs).toMatchObject({ status: 'warn', details: { otherDomainCount: 1 } });
    expect(theirs.message).toContain('comes from another domain');
    expect(theirs.details!['recommendation']).toContain('not on your own domain');
    const both = judge(minifyCssRule, 'css', 'https://widget.test/w.css', 'https://cdn.shop.test/a.css');
    expect(both.message).toContain('1 of them comes from another domain');
    expect(both.details!['recommendation']).toBeUndefined();
  });
});

describe('perf-text-compression', () => {
  it('asks nothing of a response with next to nothing to save', () => {
    expect(run(textCompressionRule, 'google-site-verification: google1.html', { headers: {} }).status).toBe('pass');
    expect(run(textCompressionRule, `<p>${'Text. '.repeat(1000)}</p>`, { headers: {} }).status).toBe('warn');
  });
});

describe('perf-asset-cache-policy', () => {
  const judge = (...assets: AssetInfo[]) => run(assetCachePolicyRule, '', { assets });

  it('takes another domain\'s measuring request for no file', () => {
    expect(judge(asset('https://ads.test/collect?v=1', 'image'), asset('https://ads.test/pixel/?id=1', 'image'), asset('https://ads.test/sync_cookie_image?x=1', 'image'))).toMatchObject({
      status: 'pass',
      details: { staticAssetCount: 0, measurementRequests: 3 },
    });
  });

  it.each([
    ['an outside script', asset('https://ads.test/tr/config?v=1', 'script')],
    ['a picture with a file name', asset('https://img.test/pixel/shoe.jpg?w=100', 'image')],
    ['a picture with no measuring word', asset('https://img.test/photo/1a2b?w=100', 'image')],
    ['the site\'s own address', asset('https://shop.test/pixel/?id=1', 'image')],
  ])('keeps %s', (_, one) => {
    expect(judge(one).status).toBe('warn');
  });

  it('lists the site\'s own files first', () => {
    const { details } = judge(asset('https://widget.test/w.js', 'script'), asset('https://shop.test/a.js', 'script', { 'cache-control': 'max-age=60' }));
    expect(details!['offenders']).toEqual(['https://shop.test/a.js', 'https://widget.test/w.js']);
  });
});
