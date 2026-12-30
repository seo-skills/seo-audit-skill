import { describe, expect, it } from 'vitest';
import '../rules/loader.js';
import { RuleRunner } from '../audit/rule-runner.js';
import type { RuleSelection } from '../audit/rule-selection.js';
import { getRuleById } from '../rules/registry.js';
import { createTestContext, createTestSite } from '../testing/test-context.js';
import { titleUniqueRule } from '../rules/core/title-unique.js';
import { instantRefreshTarget, NOT_ASKED_OF_REFRESH } from './refresh-pages.js';

/** What angular.dev serves at /docs */
const stub = (content: string) =>
  `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Redirecting</title><meta http-equiv="refresh" content="${content}"></head><body><pre>Redirecting to <a href="/overview">/overview</a></pre></body></html>`;
const at = (html: string, overrides = {}) => createTestContext(html, { url: 'https://example.com/docs', ...overrides });

async function statuses(html: string, ids: string[]) {
  const rules = ids.map((id) => getRuleById(id)!);
  const selection = { categories: [{ id: 'core', name: 'Core' }], enabledIn: () => rules, optionsFor: () => undefined } as unknown as RuleSelection;
  const quiet = () => {};
  const runner = new RuleRunner(selection, { measureCwv: false, signal: undefined, onCategoryStart: quiet, onCategoryComplete: quiet, onRuleComplete: quiet });
  const [category] = await runner.runCategories(at(html), { kind: 'all' });
  return Object.fromEntries(category.results.map((result) => [result.ruleId, result.status]));
}

describe('a page that is only an instant refresh', () => {
  it('is recognised by the meta element or the header', () => {
    expect(instantRefreshTarget(at(stub('0; url=/overview')))).toBe('https://example.com/overview');
    expect(instantRefreshTarget(at('<p>x</p>', { headers: { refresh: '0;url=/b' } }))).toBe('https://example.com/b');
  });

  it('is not one that waits, reloads itself, or refreshes only without scripts', () => {
    expect(instantRefreshTarget(at(stub('5; url=/overview')))).toBeUndefined();
    expect(instantRefreshTarget(at(stub('0')))).toBeUndefined();
    expect(instantRefreshTarget(at(stub('0; url=/docs#top')))).toBeUndefined();
    expect(instantRefreshTarget(at('<head><noscript><meta http-equiv="refresh" content="0; url=/nojs"></noscript></head>'))).toBeUndefined();
  });

  it('is not asked for a description, but its refresh and its noindex are reported', async () => {
    const ids = ['core-description-present', 'core-h1-present', 'redirect-meta-refresh', 'core-robots-meta'];
    const html = stub('0; url=/overview').replace('<title>', '<meta name="robots" content="noindex"><title>');
    expect(await statuses(html, ids)).toEqual({
      'core-description-present': 'not-measured',
      'core-h1-present': 'not-measured',
      'redirect-meta-refresh': 'warn',
      'core-robots-meta': 'warn',
    });
    // The closest page people do read: it waits five seconds
    expect((await statuses(stub('5; url=/overview'), ids))['core-description-present']).toBe('fail');
  });

  it('names rules that exist', () => {
    for (const id of NOT_ASKED_OF_REFRESH) expect(getRuleById(id), id).toBeDefined();
  });
});

describe('/page/1 is the first page of a series', () => {
  it('is compared with the others; /page/2 and ?page=1 are not', async () => {
    const html = '<html><head><title>Quotes to Scrape</title></head><body>x</body></html>';
    const urls = ['/tag/love/page/1/', '/tag/life/page/1/', '/tag/love/page/2/', '/list?page=1'].map((path) => `https://example.com${path}`);
    const { contexts } = await createTestSite(urls.map((url) => ({ url, html })));
    const seen = await Promise.all(urls.map(async (url) => (await titleUniqueRule.run(contexts.get(url)!)).status));
    expect(seen).toEqual(['warn', 'warn', 'not-measured', 'not-measured']);
  });
});
