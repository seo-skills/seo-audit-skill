import { expect, it } from 'vitest';
import { loadAllRules } from '../rules/loader.js';
import { createTestContext } from '../testing/test-context.js';
import { RuleRunner, type RulePhase } from './rule-runner.js';
import { RuleSelection } from './rule-selection.js';

it('gives everything else a turn between the categories of a page, during a crawl and after it', async () => {
  await loadAllRules();
  const selection = new RuleSelection({ categories: ['mobile', 'url', 'i18n'], enableRules: ['*'], disableRules: [], ruleOptions: {} });
  const all = new Set(selection.categories.flatMap((category) => selection.enabledIn(category.id)).map((rule) => rule.id));
  const phases: RulePhase[] = [{ kind: 'all' }, { kind: 'site', left: all }, { kind: 'page', left: new Set(), onComputed: () => {} }];
  for (const phase of phases) {
    const runner = new RuleRunner(selection, { measureCwv: false, onCategoryStart: () => {}, onCategoryComplete: () => {}, onRuleComplete: () => {} });
    let turns = 0;
    let scoring = true;
    const other = () => {
      turns++;
      if (scoring) setImmediate(other);
    };
    setImmediate(other);
    // What a page's rules ask of the network is not the point: these ask nothing
    await runner.runCategories(createTestContext('<html lang="en"><body><h1>Page</h1></body></html>', { url: 'https://example.com/a' }), phase);
    scoring = false;
    expect(turns, phase.kind).toBeGreaterThanOrEqual(3);
  }
});
