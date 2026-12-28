import { describe, expect, it } from 'vitest';
import '../rules/loader.js';
import { RuleRunner } from '../audit/rule-runner.js';
import type { RuleSelection } from '../audit/rule-selection.js';
import { getRuleById } from '../rules/registry.js';
import { createTestContext } from '../testing/test-context.js';
import { isBareShell, NOT_KNOWN_OF_SHELL } from './script-shell.js';

const page = (body: string) => `<!doctype html><html lang="en"><head><title>Sign in</title></head><body>${body}</body></html>`;
const SHELL = page('<noscript>You need to enable JavaScript to sign in.</noscript><div id="root"></div><script src="/app.js"></script>');

async function statuses(html: string, overrides = {}) {
  const rules = [...NOT_KNOWN_OF_SHELL, 'core-description-present'].map((id) => getRuleById(id)!);
  const selection = { categories: [{ id: 'core', name: 'Core' }], enabledIn: () => rules, optionsFor: () => undefined } as unknown as RuleSelection;
  const quiet = () => {};
  const runner = new RuleRunner(selection, { measureCwv: false, signal: undefined, onCategoryStart: quiet, onCategoryComplete: quiet, onRuleComplete: quiet });
  const [category] = await runner.runCategories(createTestContext(html, { url: 'https://example.com/login', ...overrides }), { kind: 'all' });
  return Object.fromEntries(category.results.map((result) => [result.ruleId, result.status]));
}

describe('a page whose HTML is a shell that a script fills', () => {
  it('is not said to lack a heading or a main region, but its head is judged', async () => {
    const seen = await statuses(SHELL);
    for (const id of NOT_KNOWN_OF_SHELL) expect(seen[id], id).toBe('not-measured');
    expect(seen['core-description-present']).toBe('fail');
  });

  it('is judged when the server sends any of its body, however short', async () => {
    const form = page('<form><label>Your text</label><textarea name="text"></textarea></form><script src="/app.js"></script>');
    expect((await statuses(form))['core-h1-present']).toBe('fail');
    expect((await statuses(page('<a href="/">Home</a><script src="/app.js"></script>')))['a11y-main-landmark']).toBe('fail');
  });

  it('is one only until a browser renders it, and only with a script to fill it', () => {
    const context = createTestContext(SHELL);
    expect(isBareShell(context)).toBe(true);
    expect(isBareShell({ ...context, rendered$: context.$ })).toBe(false);
    expect(isBareShell(createTestContext(page('Nothing here')))).toBe(false);
  });
});
