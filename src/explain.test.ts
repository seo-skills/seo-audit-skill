import { describe, it, expect, afterEach, vi } from 'vitest';
import './rules/loader.js';
import { explainRule, formatExplanation, listRuleIds } from './explain.js';
import { runExplain } from './commands/explain.js';
import { getAllRules, getRuleCount } from './rules/registry.js';
import { defineRule, pass } from './rules/define-rule.js';
import { buildRuleMetadata } from './dashboard/queries.js';

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe('explainRule', () => {
  it('explains a known rule with its weight, fix and a paste-ready override', () => {
    const explanation = explainRule('core-canonical-present');
    if ('unknown' in explanation) throw new Error('expected a rule');
    expect(explanation.category).toBe('core');
    expect(explanation.fix).toContain('canonical');
    expect(explanation.overrideExample).toContain('"core-canonical-present" = { priority = "low" }');
    const text = formatExplanation(explanation);
    expect(text).toContain('core-canonical-present: ');
    expect(text).toContain('Weight: ');
  });

  it('suggests the closest ids for an unknown one', () => {
    expect(explainRule('core-canonical-presnt')).toEqual({
      unknown: 'core-canonical-presnt',
      suggestions: ['core-canonical-present'],
    });
  });

  it('says a rule is judged only when the run renders', () => {
    const explanation = explainRule('perf-http2');
    if ('unknown' in explanation) throw new Error('expected a rule');
    expect(explanation).toMatchObject({ requiresRender: false, renderOptional: true });
    expect(formatExplanation(explanation)).toContain(
      'Judged only with a browser render: without --render it is not measured (not requested)'
    );
    const other = explainRule('core-canonical-present');
    if ('unknown' in other) throw new Error('expected a rule');
    expect(formatExplanation(other)).not.toContain('browser render');
  });

  it('lists every rule, or one category', () => {
    expect(listRuleIds()).toHaveLength(getRuleCount());
    const security = listRuleIds('security');
    expect(security.length).toBeGreaterThan(0);
    expect(security.every((r) => r.category === 'security')).toBe(true);
  });
});

describe('seomator explain', () => {
  it('exits 2 with the suggestion for an unknown id', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await runExplain('core-canonical-presnt', {});
    expect(process.exitCode).toBe(2);
    expect(err.mock.calls.flat().join(' ')).toContain('core-canonical-present');
  });

  it('prints JSON with --json', async () => {
    const out: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((s) => void out.push(String(s)));
    await runExplain('url-underscores', { json: true });
    expect(JSON.parse(out.join('\n')).id).toBe('url-underscores');
  });
});

describe('advisory rules that stay notes', () => {
  const printed = async (ruleId: string) => {
    const out: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((s) => void out.push(String(s)));
    await runExplain(ruleId, {});
    return out.join('\n');
  };

  // Advisory by design: a hint whose threshold no search engine sets, or a
  // header browsers already default, never waits to be promoted
  const NOTES = [
    'core-canonical-header',
    'core-canonical-loop',
    'core-description-length',
    'core-title-length',
    'eeat-trust-signals',
    'eeat-ymyl-detection',
    'geo-noai-signals',
    'i18n-hreflang-x-default',
    'perf-inline-css-size',
    'perf-js-file-size',
    'redirect-resource',
    'security-external-links',
    'security-x-content-type-options',
    'security-x-frame-options',
  ];

  it.each(NOTES)('%s is explained as a note, never as waiting for promotion', async (ruleId) => {
    const text = await printed(ruleId);
    expect(text).toContain('Advisory: a note, reported and never counted in the score');
    expect(text).not.toMatch(/once promoted|score yet/);
    const explanation = explainRule(ruleId);
    if ('unknown' in explanation) throw new Error('expected a rule');
    expect(explanation).toMatchObject({ advisory: true, informational: true });
  });

  it('a new advisory check still says it is not counted yet', async () => {
    const text = await printed('social-tags-in-body');
    expect(text).toContain('once promoted. Advisory: reported, not counted in the score yet');
  });

  it('only those rules are notes for good', () => {
    expect(getAllRules().filter((rule) => rule.informational).map((rule) => rule.id).sort()).toEqual(NOTES);
  });

  it('reaches the dashboard and desktop chips through the rule metadata', () => {
    const metadata = buildRuleMetadata([
      { ruleId: 'core-canonical-loop', ruleName: 'x' },
      { ruleId: 'social-tags-in-body', ruleName: 'y' },
    ]);
    expect(metadata['core-canonical-loop']?.informational).toBe(true);
    expect(metadata['social-tags-in-body']?.informational).toBeUndefined();
  });

  it('must be advisory', () => {
    expect(() =>
      defineRule({
        id: 'test-informational-scored',
        name: 'Test',
        description: 'Test',
        category: 'core',
        weight: 1,
        informational: true,
        run: () => pass('test-informational-scored', 'ok'),
      })
    ).toThrow(/informational rule must also be advisory/);
  });
});
