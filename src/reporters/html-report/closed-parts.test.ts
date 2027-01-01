// @vitest-environment jsdom
/** The report is closed by category: a link, a filter or a page chosen opens what it leads to */
import { beforeEach, expect, it } from 'vitest';
import '../../rules/loader.js';
import type { AuditResult } from '../../types.js';
import { buildCategoryResult } from '../../scoring/scoring.js';
import { notMeasured } from '../../rules/define-rule.js';
import { renderHtmlReport } from '../html-reporter.js';
import { generateStyles } from './styles.js';

const PAGES = ['https://shop.test/', 'https://shop.test/a'];
const at = (page: number, ruleId: string, status: 'pass' | 'warn' | 'fail') => ({ ruleId, status, score: 0, weight: 1, message: `${ruleId} said`, details: { pageUrl: PAGES[page]! } });
const result: AuditResult = {
  url: PAGES[0]!,
  overallScore: 60,
  categoryResults: [
    buildCategoryResult('core', [at(0, 'core-title-present', 'fail'), at(1, 'core-title-present', 'pass')]),
    buildCategoryResult('links', [at(0, 'links-broken-internal', 'pass'), at(1, 'links-broken-internal', 'warn')]),
    buildCategoryResult('mobile', [{ ...notMeasured('mobile-tap-targets', 'Needs a render', { pageUrl: PAGES[0]! }, 'needs-render') }]),
  ],
  timestamp: new Date(0).toISOString(),
  crawledPages: 2,
  coverage: { pages: PAGES, detail: 'per-page' },
};

const open = () => [...document.querySelectorAll('details.category-section[open], details.closed-row[open]')].map(({ id }) => id);
const click = (selector: string) => document.querySelector(selector)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

beforeEach(() => {
  history.replaceState(null, '', '/');
  const html = renderHtmlReport(result);
  document.documentElement.innerHTML = html.slice(html.indexOf('<head>'), html.indexOf('</html>'));
  window.matchMedia = (() => ({ matches: false })) as never;
  Element.prototype.scrollIntoView = () => {};
  const script = document.querySelector('body script')!.textContent!;
  new Function('localStorage', script)({ getItem: () => 'light', setItem: () => {} });
});

it('starts closed, with each part one link away', () => {
  expect(open()).toEqual([]);
  const links = [...document.querySelectorAll<HTMLAnchorElement>('main a[href^="#"]')].map((link) => link.getAttribute('href')!);
  expect(links).toEqual(expect.arrayContaining(['#score', '#points', '#fixes', '#all-checks', '#not-measured', '#category-core', '#rule-core-title-present']));
  for (const href of links) expect(document.getElementById(href.slice(1)), href).not.toBeNull();
});

it('opens the category of a fix, and a closed row', () => {
  click('a[href="#rule-links-broken-internal"]');
  expect(open()).toEqual(['category-links']);
  click('a[href="#not-measured"]');
  expect(open()).toEqual(['category-links', 'not-measured']);
});

it('opens the category from anywhere on the row of a fix', () => {
  click('tr[data-rule-id="core-title-present"] .fb-num');
  expect(open()).toEqual(['category-core']);
});

it('opens the categories that have what is asked for', () => {
  click('[data-filter="warn"]');
  expect(open()).toEqual(['category-links']);
  click('[data-filter="all"]');
  const select = document.querySelector<HTMLSelectElement>('#url-filter')!;
  select.value = PAGES[0]!;
  select.dispatchEvent(new Event('change'));
  expect(open()).toContain('category-core');
});

it('has no green for a pass, and no colour for a count of nothing', () => {
  const section = document.querySelector('#category-links')!;
  expect(section.querySelector('.category-stats')!.textContent).toMatch(/1 passed\s+1 warning\s+0 failed/);
  expect(section.querySelector('.category-stat.fail')).toBeNull();
  const used = generateStyles().replace(/--[\w-]+:[^;]+;/g, '');
  expect(used).not.toContain('var(--color-info');
  expect(used.match(/[^}]*\{[^}]*var\(--color-pass[^}]*\}/g) ?? []).toEqual([]);
});

it('draws the chosen filter in the colour meant for the accent', () => {
  expect(/\.filter-tab\.active \{([^}]*)\}/.exec(generateStyles())![1]).toContain('color: var(--color-on-accent)');
});

it('keeps the counts, the previews and the heading outline of the page in a closed row of their own', () => {
  const html = renderHtmlReport({
    ...result,
    page: { title: 'A shop', description: 'Sells things', og: { title: 'A shop, shared' }, headings: [{ level: 1, text: 'Welcome in' }], metrics: { wordCount: 321, internalLinks: 4, externalLinks: 5, images: 6, textRatio: 7 } },
  });
  document.documentElement.innerHTML = html.slice(html.indexOf('<head>'), html.indexOf('</html>'));
  const row = document.querySelector<HTMLDetailsElement>('details#page')!;
  expect(row.open).toBe(false);
  for (const kept of ['321', '7%', 'A shop', 'Sells things', 'A shop, shared', 'Welcome in']) expect(row.textContent).toContain(kept);
  expect(document.querySelector('.contents a[href="#page"]')).not.toBeNull();
});

it('writes its counts as the app does: one warning, 6,762 passed, 1,200 pages', () => {
  const pages = Array.from({ length: 1200 }, (_, i) => `https://shop.test/${i}`);
  const [core, ...others] = result.categoryResults;
  const large = renderHtmlReport({ ...result, crawledPages: 1200, coverage: { pages, detail: 'aggregated' }, categoryResults: [{ ...core!, passCount: 6762, warnCount: 1, failCount: 1034 }, ...others] });
  expect(large).toContain('>6,762 passed<');
  expect(large).toContain('>1 warning<');
  expect(large).toContain('>1,034 failed<');
  expect(large).toContain('<span>1,200 pages</span>');
  expect(large).toContain('<summary>1,200 pages audited</summary>');
});
