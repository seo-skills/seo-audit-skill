/**
 * One audit, one set of numbers, on every surface.
 *
 * A stored crawl keeps one row per rule with a sample of its pages. The
 * reports read from it said "1 page" (HTML) or nothing (console) for a problem
 * on every page; the Markdown summary set per-page passes beside grouped
 * findings and added them up; the HTML header counted a rule that failed on
 * one page and warned on another twice. Each surface is read back here the way
 * a person or a script reads it, and held to the result itself.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import '../rules/loader.js';
import { buildAuditResult, buildCategoryResult } from '../scoring/scoring.js';
import { tallyResults } from '../scoring/rule-tally.js';
import { categories, getCategoryById } from '../categories/index.js';
import { tempDatabase } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { getAuditDetail } from '../dashboard/queries.js';
import { renderTerminalReport } from './terminal.js';
import { renderMarkdownReport } from './markdown-reporter.js';
import { renderLlmReport } from './llm-reporter.js';
import { renderHtmlReport } from './html-reporter.js';
import type { AuditResult, StoredAuditResult, CategoryResult, RuleResult } from '../types.js';

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const PAGES = Array.from({ length: 12 }, (_, i) => `https://site.test/p/${i}`);

type Status = RuleResult['status'];
const SCORES: Record<Status, number> = { pass: 100, warn: 50, fail: 0, 'not-measured': 50 };

/** What each rule says on each page */
const RULES: Record<string, { advisory?: true; on: (page: number) => Status }> = {
  'core-title-present': { on: () => 'fail' },
  'core-description-length': { on: (page) => (page < 7 ? 'warn' : 'pass') },
  'core-canonical-present': { on: () => 'pass' },
  'core-canonical-loop': { advisory: true, on: (page) => (page < 4 ? 'fail' : 'pass') },
  'perf-render-blocking': { on: (page) => (page < 3 ? 'fail' : page < 9 ? 'warn' : 'pass') },
  'perf-http2': { on: () => 'not-measured' },
};

function audit(pages: string[], includePassed = false): AuditResult {
  const categoryResults = ['core', 'perf'].map((categoryId): CategoryResult => {
    const rows = Object.entries(RULES)
      .filter(([ruleId]) => ruleId.startsWith(`${categoryId}-`))
      .flatMap(([ruleId, rule]) =>
        pages.map((pageUrl, page): RuleResult => {
          const status = rule.on(page);
          return {
            ruleId,
            status,
            score: SCORES[status],
            weight: status === 'not-measured' ? 0 : 5,
            message: `${ruleId} says ${status}`,
            details: { pageUrl },
            ...(rule.advisory && { advisory: true }),
          };
        })
      );
    const scored = buildCategoryResult(categoryId, rows);
    return { ...scored, rules: tallyResults(rows), results: rows.filter((row) => includePassed || row.status !== 'pass') };
  });
  const coverage = { pages, detail: 'per-page' as const };
  return buildAuditResult(pages[0]!, categoryResults, categories, '2026-12-25T00:00:00.000Z', pages.length, undefined, undefined, coverage);
}

/** Score, then each category as score, passed, warned, failed, not measured */
interface Numbers {
  score: number;
  pages: number;
  categories: Record<string, number[]>;
  /** Pages each rule failed or warned on */
  affected: Record<string, number>;
}

const num = (text: string | undefined): number => Number(text ?? 0);
const idOf = (name: string): string => categories.find((c) => c.name === name)!.id;

function expected(result: AuditResult): Numbers {
  const affected: Record<string, number> = {};
  for (const rule of result.categoryResults.flatMap((c) => c.rules ?? [])) {
    if (rule.warned + rule.failed > 0) affected[rule.ruleId] = rule.warned + rule.failed;
  }
  return {
    score: result.overallScore,
    pages: result.crawledPages,
    categories: Object.fromEntries(
      result.categoryResults.map((c) => [c.categoryId, [c.score, c.passCount, c.warnCount, c.failCount, c.notMeasuredCount ?? 0]])
    ),
    affected,
  };
}

function fromTerminal(result: AuditResult): Numbers {
  const lines: string[] = [];
  const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void lines.push(args.join(' ')));
  renderTerminalReport(result);
  spy.mockRestore();
  const text = lines.join('\n').replace(ANSI, '');
  const affected: Record<string, number> = {};
  for (const [, ruleId, message] of text.matchAll(/^ {2}([\w-]+) .*\((?:error|warning)\).*\n(.*)$/gm)) {
    affected[ruleId!] = (affected[ruleId!] ?? 0) + num(/\((\d+) pages(?:: \d+ failed, \d+ with a warning)?\)(?:, (?:on every page checked|one finding (?:for the whole site|per host)))?$/.exec(message!)?.[1] ?? '1');
  }
  const counts = /^(.{20}) \S+ (\d+)%\n {2}Passed: (\d+)(?: \| Warnings: (\d+))?(?: \| Failed: (\d+))?(?: \| Not measured: (\d+))?$/gm;
  // The heading over a category's issues repeats the breakdown's counts
  for (const category of result.categoryResults) {
    const name = getCategoryById(category.categoryId)!.name;
    const heading = new RegExp(`^${name} \\((.*)\\)$`, 'm').exec(text)![1]!;
    expect(num(/(\d+) errors/.exec(heading)?.[1])).toBe(category.failCount);
    expect(num(/([\d,]+) warnings?/.exec(heading)?.[1])).toBe(category.warnCount);
  }
  return {
    score: num(/Health Score: (\d+)\/100/.exec(text)?.[1]),
    pages: num(/• (\d+) pages?/.exec(text)?.[1]),
    categories: Object.fromEntries([...text.matchAll(counts)].map((m) => [idOf(m[1]!.trim()), m.slice(2, 7).map(num)])),
    affected,
  };
}

function fromMarkdown(result: AuditResult): Numbers {
  const text = renderMarkdownReport(result);
  const row = /^\| ([^|]+) \| (\d+) \S+ \| (\d+) \| (\d+) \| (\d+) \| (\d+) \|$/gm;
  const affected: Record<string, number> = {};
  for (const section of text.split(/^### /m).slice(1)) {
    const ruleId = section.split('\n')[0]!.replace(/`/g, '');
    affected[ruleId] = (affected[ruleId] ?? 0) + num(/\*\*Affects:\*\* (\d+) of/.exec(section)?.[1] ?? '1');
  }
  const total = (label: string) => num(new RegExp(`${label} \\| (\\d+) \\|`).exec(text)?.[1]);
  const sum = (pick: (c: CategoryResult) => number) => result.categoryResults.reduce((n, c) => n + pick(c), 0);
  expect(total('Passed')).toBe(sum((c) => c.passCount));
  expect(total('Warnings')).toBe(sum((c) => c.warnCount));
  expect(total('Failures')).toBe(sum((c) => c.failCount));
  expect(total('Total Checks')).toBe(Object.keys(RULES).length * result.crawledPages);
  return {
    score: num(/\*\*(\d+)\/100\*\*/.exec(text)?.[1]),
    pages: num(/\*\*Pages Audited:\*\* (\d+)/.exec(text)?.[1] ?? '1'),
    categories: Object.fromEntries([...text.matchAll(row)].map((m) => [idOf(m[1]!), m.slice(2, 7).map(num)])),
    affected,
  };
}

function fromLlm(result: AuditResult): Numbers {
  const text = renderLlmReport(result);
  const affected: Record<string, number> = {};
  for (const [, ruleId, pages] of text.matchAll(/^<issue severity="\w+" rule="([^"]+)" cat="\w+"(?: pages="(\d+)")?/gm)) {
    affected[ruleId!] = (affected[ruleId!] ?? 0) + num(pages ?? '1');
  }
  return {
    score: num(/ score="(\d+)"/.exec(text)?.[1]),
    pages: num(/ pages="(\d+)"/.exec(text)?.[1]),
    categories: Object.fromEntries(
      [...text.matchAll(/<cat id="(\w+)" score="(\d+)" p="(\d+)" w="(\d+)" f="(\d+)"(?: nm="(\d+)")?\/>/g)].map((m) => [m[1]!, m.slice(2, 7).map(num)])
    ),
    affected,
  };
}

function fromHtml(result: AuditResult): Numbers {
  const text = renderHtmlReport(result);
  const affected: Record<string, number> = {};
  for (const card of text.split('<div class="rule-card"').slice(1)) {
    if (!/data-status="(fail|warn)"/.test(card)) continue;
    const ruleId = /data-rule-id="([^"]+)"/.exec(card)![1]!;
    const inline = card.split('rule-fix')[0]!.match(/<div class="pages-inline">[\s\S]*?<\/div>/)?.[0].match(/<a /g)?.length;
    affected[ruleId] = (affected[ruleId] ?? 0) + num(/<summary>(\d+) pages affected/.exec(card)?.[1] ?? String(inline ?? 1));
  }
  const facts = Object.fromEntries([...text.matchAll(/<dt>([^<]+)<\/dt><dd>(\d+)<\/dd>/g)].map((m) => [m[1]!, num(m[2])]));
  // Rules, each counted once by its worst page
  expect(facts).toMatchObject({ 'Failing rules': 2, 'Warning rules': 1, 'Passing rules': 1, 'Not measured': 1, 'Advisory, not scored': 1, Total: 6 });
  const section = /id="category-(\w+)">[\s\S]*?class="category-score"[^>]*>(\d+)\/100[\s\S]*?(\d+) passed[\s\S]*?([\d,]+) warnings?[\s\S]*?(\d+) failed<\/span>\s*(?:<span class="category-stat not-measured">(\d+))?/g;
  return {
    score: num(/class="score-value"[^>]*>(\d+)</.exec(text)?.[1]),
    pages: num(/<span>(\d+) pages<\/span>/.exec(text)?.[1] ?? '1'),
    categories: Object.fromEntries([...text.matchAll(section)].map((m) => [m[1]!, m.slice(2, 7).map(num)])),
    affected,
  };
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

function stored(result: AuditResult): StoredAuditResult {
  const temp = tempDatabase();
  cleanups.push(temp.cleanup);
  const saved = saveAuditToDatabase(result, { db: temp.db });
  return getAuditDetail(temp.db, saved.auditId)!.result;
}

const SURFACES = { console: fromTerminal, markdown: fromMarkdown, llm: fromLlm, html: fromHtml };

describe.each([
  ['a crawl', PAGES],
  ['a single page', PAGES.slice(0, 1)],
])('%s', (_name, pages) => {
  const live = audit(pages);
  const numbers = expected(live);

  it.each(Object.entries(SURFACES))('reads the same in the %s report, live, stored and with the passes listed', (_surface, read) => {
    expect(read(live)).toEqual(numbers);
    expect(read(audit(pages, true))).toEqual(numbers);
    expect(read(stored(live) as AuditResult)).toEqual(numbers);
  });
});
