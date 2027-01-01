/**
 * Every rule says what it speaks of. A new rule in neither list would run on a
 * redirect's body and on an error shown with status 200, as 250 rules once did.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { loadAllRules } from '../rules/loader.js';
import { getAllRules, getRuleById } from '../rules/registry.js';
import { NOT_KNOWN_OF_SHELL } from '../pages/script-shell.js';
import { ERROR_PAGE_RULES } from '../pages/error-pages.js';
import { ANSWER_RULES, CONTENT_RULES, isAskedOf, SCREEN_RULES } from './page-rules.js';

const LISTS = [CONTENT_RULES, SCREEN_RULES, ANSWER_RULES];

describe('what each rule speaks of', () => {
  beforeAll(() => loadAllRules());

  it('is decided for every rule, once', () => {
    const ids = getAllRules().map(({ id }) => id);
    const listed = (id: string) => LISTS.filter((list) => list.has(id)).length;
    expect(ids.filter((id) => listed(id) === 0), 'add these to CONTENT_RULES, SCREEN_RULES or ANSWER_RULES in page-rules.ts').toEqual([]);
    expect(ids.filter((id) => listed(id) > 1), 'in more than one').toEqual([]);
    expect(LISTS.flatMap((list) => [...list]).filter((id) => !getRuleById(id)), 'no such rule').toEqual([]);
  });

  it('agrees with the lists for errors and for shells', () => {
    expect([...ERROR_PAGE_RULES].filter((id) => !ANSWER_RULES.has(id))).toEqual([]);
    expect([...NOT_KNOWN_OF_SHELL].filter((id) => ANSWER_RULES.has(id))).toEqual([]);
  });

  it('asks the screen a visitor sees what its visitor meets, and nothing of an answer without one', () => {
    const idsOf = (prefix: RegExp) => getAllRules().map(({ id }) => id).filter((id) => prefix.test(id));
    for (const kind of ['sign-in', 'error-screen'] as const) {
      expect(idsOf(/^(?:a11y|security|cwv|perf)-|^technical-form|^htmlval-missing|^core-viewport/).filter((id) => !isAskedOf(id, kind)), kind).toEqual([]);
      expect(idsOf(/^(?:schema|social|eeat|geo-semantic|legal|core-(?:title|description|h1|canonical-present)|content-(?:word|article|thin))/).filter((id) => isAskedOf(id, kind)), kind).toEqual([]);
    }
    for (const kind of ['redirect', 'feed', 'sends-on', 'ownership-file'] as const) {
      expect([...CONTENT_RULES, ...SCREEN_RULES].filter((id) => isAskedOf(id, kind)), kind).toEqual([]);
      expect([...ANSWER_RULES].filter((id) => !isAskedOf(id, kind)), kind).toEqual([]);
    }
  });

  it('keeps the rules that report a wrong answer, its headers and its links', () => {
    const speak = getAllRules().filter(({ id, category }) => category === 'redirect' || category === 'security' || /^technical-(?:soft-404|server-error|4xx|timeout|bad-content)/.test(id) || (category === 'links' && !/^links-(?:internal-present|dead-end-pages)$/.test(id)));
    expect(speak.length).toBeGreaterThan(60);
    expect(speak.filter(({ id }) => !ANSWER_RULES.has(id)).map(({ id }) => id)).toEqual([]);
  });
});
