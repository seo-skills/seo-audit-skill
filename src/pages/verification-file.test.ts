import { describe, expect, it } from 'vitest';
import '../rules/loader.js';
import { RuleRunner } from '../audit/rule-runner.js';
import type { RuleSelection } from '../audit/rule-selection.js';
import { getRuleById } from '../rules/registry.js';
import { createTestContext } from '../testing/test-context.js';

async function answers(html: string) {
  const rules = ['core-title-present', 'core-favicon-present', 'core-nosnippet'].map((id) => getRuleById(id)!);
  const selection = { categories: [{ id: 'core', name: 'Core' }], enabledIn: () => rules, optionsFor: () => undefined } as unknown as RuleSelection;
  const quiet = () => {};
  const runner = new RuleRunner(selection, { measureCwv: false, signal: undefined, onCategoryStart: quiet, onCategoryComplete: quiet, onRuleComplete: quiet });
  const [{ results }] = await runner.runCategories(createTestContext(html, { url: 'https://example.com/google0a1b.html' }), { kind: 'all' });
  return Object.fromEntries(results.map((result) => [result.ruleId, result.reason ?? result.status]));
}

describe('a file that proves who owns the site', () => {
  it('is not asked for a title or an icon', async () => {
    const asked = await answers('google-site-verification: google0a1b.html\n');
    expect(asked).toEqual({ 'core-title-present': 'not-applicable', 'core-favicon-present': 'not-applicable', 'core-nosnippet': 'pass' });
  });

  it('is only that file, not a page that mentions it or an empty one', async () => {
    for (const html of ['<p>google-site-verification: google0a1b.html</p>', 'google-site-verification: google0a1b.html <h1>Shop</h1>', '']) {
      expect((await answers(html))['core-title-present'], html).toBe('fail');
    }
  });
});
