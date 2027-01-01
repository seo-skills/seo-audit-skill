/** A finding about the site is drawn once, and is no change of a page */
import { describe, expect, it } from 'vitest';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { SiteFindings } from './SiteFindings.js';
import { IssueChanges } from './IssueChanges.js';
import { PageRow } from './ChangedPages.js';
import { PageComparisonView, changeCount } from '../page-panel/Changes.js';
import type { CrawlChanges } from '../../../src/dashboard/contract.js';
import type { PageComparison, RuleIssueChange, SiteFindingChange } from '../../../src/storage/audits-db/crawl-diff-model.js';

const GREEN = 'var(--color-pass)';
const RED = 'var(--color-fail)';
const RULE = 'crawl-sitemap-non-200';
const draw = (element: ReactElement) => renderToStaticMarkup(createElement(MemoryRouter, null, element));

const finding = (over: Partial<SiteFindingChange>): SiteFindingChange => ({
  ruleId: RULE, ruleName: 'Non-200 URLs in Sitemap', categoryId: 'crawl', advisory: false, hosts: ['x.test'], change: 'appeared', differs: false,
  before: { status: 'pass', message: null, items: [], pages: 0 },
  after: { status: 'warn', message: '1 sitemap URL redirects', items: [{ value: 'https://x.test/old', note: 'answers 301' }], pages: 24 },
  ...over,
});
const findings = (...siteFindings: SiteFindingChange[]) => draw(createElement(SiteFindings, { changes: { siteFindings } as unknown as CrawlChanges }));

describe('site findings', () => {
  it('says what appeared, the URL it names and how many pages have it', () => {
    const html = findings(finding({}));
    expect(html).toContain(`color:${RED}">Appeared`);
    expect(html).toContain('1 sitemap URL redirects');
    expect(html).toContain('https://x.test/old');
    expect(html).toContain('answers 301');
    expect(html).toContain('0 → 24');
    expect(html).not.toContain('x.test</code>');
    expect(findings()).toBe('');
  });

  it('is green only for a fix, and says then what it was', () => {
    const gone = finding({}).after;
    const html = findings(finding({ change: 'resolved', before: gone, after: finding({}).before }));
    expect(html).toContain(`color:${GREEN}">Resolved`);
    expect(html).toContain('Before: ');
    expect(html).toContain('https://x.test/old');
    const unread = findings(finding({ change: 'not-measured-now', before: gone, after: { status: 'not-measured', message: 'The sitemap was not read', items: [], pages: 0 } }));
    expect(unread).not.toContain(GREEN);
    expect(unread).not.toContain(RED);
    expect(unread).toContain('The sitemap was not read');
  });

  it('folds what did not change, and names the hosts when there are several', () => {
    const side = finding({}).after;
    const html = findings(finding({ change: 'stayed', before: side, hosts: ['x.test'] }), finding({ change: 'stayed', differs: true, before: { ...side!, message: 'It was 3' }, hosts: ['blog.x.test'] }));
    expect(html).toMatch(/<details><summary[^>]*>Still there/);
    expect(html).toContain('Still there, not the same');
    expect(html).toContain('It was 3');
    expect(html).toContain('blog.x.test');
  });

  it('does not repeat what was said before when only the wording for its count changed', () => {
    const after = finding({}).after!;
    const drawn = (message: string) => findings(finding({ change: 'stayed', differs: true, before: { ...after, message }, after }));
    expect(drawn('1 sitemap URL(s) redirect')).not.toContain('Before: ');
    expect(drawn('2 sitemap URL(s) redirect')).toContain('Before: ');
  });
});

it('leaves it out of the issues counted page by page, and keeps their export', () => {
  const rule = { ruleId: RULE, ruleName: 'Non-200 URLs in Sitemap', before: 0, after: 24, appeared: 24, onNewPages: 0, onBrokenPages: 0, resolved: 0, stayed: 0, worse: 0, lighter: 0, notMeasuredNow: 0, noPageNow: 0, newlyMeasured: 0, site: true } as RuleIssueChange;
  const html = draw(createElement(IssueChanges, { changes: { issues: [rule] } as unknown as CrawlChanges }));
  expect(html).not.toContain(RULE);
  expect(html).toContain('No issue came or went');
  expect(html).toContain('Export CSV of every issue that changed');
});

it('is no change of a page, in its row or its own view', () => {
  const issues = [{ ruleId: RULE, ruleName: 'Non-200 URLs in Sitemap', categoryId: 'crawl', advisory: false, change: 'appeared', before: null, after: 'warn', beforeMessage: null, afterMessage: '1 sitemap URL redirects', site: true }] as PageComparison['issues'];
  const page: PageComparison = { url: 'https://x.test/a', presence: 'both', kinds: [], before: null, after: null, contentEdited: false, facts: [], metrics: [], issues };
  expect(changeCount(page)).toBe(0);
  expect(changeCount({ ...page, issues: issues.map(({ site: _site, ...issue }) => issue) })).toBe(1);
  const view = draw(createElement(PageComparisonView, { page }));
  expect(view).toContain('About the site, not this page');
  expect(view).toContain('No issue of this page alone in either audit.');
  expect(view).not.toContain(RED);

  // One of the page's own keeps its group
  const both = draw(createElement(PageComparisonView, { page: { ...page, issues: [...issues, { ...issues[0]!, ruleId: 'core-x', change: 'stayed', before: 'warn', site: undefined }] } }));
  expect(both).toMatch(/Still there <span class="figure">1</);
  expect(both).toContain('About the site, not this page');

  const row = (rule?: { id: string; name: string }) =>
    draw(createElement('table', null, createElement('tbody', null, createElement(PageRow, { page: { ...page, pageId: 1, previousPageId: 2, statusBefore: 200, statusAfter: 200, facts: [], metrics: [] }, link: { to: '/x' }, rule }))));
  expect(row()).toContain('Nothing');
  expect(row()).not.toContain(RED);
  // Asked for by name, the list still says what became of it on each page
  expect(row({ id: RULE, name: 'Non-200 URLs in Sitemap' })).toContain('Appeared');
});
