/**
 * The compare screens colour only what is a fix green and only what got worse
 * red. A page that went away, was not crawled or was not measured is neither.
 */
import { describe, expect, it } from 'vitest';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { ChangeCounts, ComparisonView } from './ComparePage.js';
import { CategoryPoints, CategoryScores } from '../components/compare/CategoryPoints.js';
import { PageComparisonView, changeCount, changeSum } from '../components/page-panel/Changes.js';
import { PageRow } from '../components/compare/ChangedPages.js';
import { IssueChanges, IssueNumbers } from '../components/compare/IssueChanges.js';
import { measuredOnPage, onlyMeasurementMoved } from '../components/compare/Measured.js';
import { robotsAnswer, sitemapAnswer } from '../components/compare/SiteFiles.js';
import { CheckChanges, checksAnswer } from '../components/compare/CheckChanges.js';
import type { CrawlChanges, StoredComparison } from '../../src/dashboard/contract.js';
import type { RuleChange } from '../../src/storage/audits-db/rule-diff.js';
import type { PageChange, PageComparison, PageIssueRow, RuleIssueChange } from '../../src/storage/audits-db/crawl-diff-model.js';

const GREEN = 'var(--color-pass)';
const RED = 'var(--color-fail)';
const draw = (element: ReactElement) => renderToStaticMarkup(createElement(MemoryRouter, null, element));

const page = (over: Partial<PageChange>): PageChange => ({
  url: 'https://x.test/a', presence: 'both', kinds: [], pageId: 1, previousPageId: 2, statusBefore: 200, statusAfter: 200, facts: [], metrics: [], issues: [], ...over,
});
const row = (over: Partial<PageChange>) => draw(createElement('table', null, createElement('tbody', null, createElement(PageRow, { page: page(over), link: { to: '/x' } }))));

describe('a changed page in the list', () => {
  it('writes both values, and a missing one as none', () => {
    const html = row({ kinds: ['title', 'description'], facts: [
      { fact: 'title', label: 'Title', before: 'Old', after: 'New' },
      { fact: 'description', label: 'Meta description', before: 'Was here', after: null },
    ] });
    expect(html).toContain('Old');
    expect(html).toContain('New');
    expect(html).toContain('>none<');
  });

  it('does not colour a page that was not crawled, whatever it had', () => {
    const html = row({ presence: 'not-requested', kinds: ['not-seen'], issues: [{ ruleId: 'r', change: 'not-seen', before: 'fail', after: null }] });
    expect(html).toContain('Not crawled this time');
    expect(html).not.toContain(GREEN);
    expect(html).not.toContain(RED);
  });

  it('counts only what came or was fixed on the page', () => {
    const html = row({ issues: [
      { ruleId: 'a', change: 'appeared', before: null, after: 'fail' },
      { ruleId: 'b', change: 'resolved', before: 'fail', after: null },
      { ruleId: 'c', change: 'not-measured-now', before: 'fail', after: 'not-measured' },
    ] });
    expect(html).toContain(`color:${RED}">1<`);
    expect(html).toContain(`color:${GREEN}">1<`);
  });
});

const rule = (over: Partial<RuleIssueChange>): RuleIssueChange => ({
  ruleId: 'core-x', ruleName: 'X', categoryId: 'core', advisory: false, before: 0, after: 0, change: 0, appeared: 0, onNewPages: 0, onBrokenPages: 0, resolved: 0,
  onGonePages: 0, onErrorPages: 0, onUnseenPages: 0, notMeasuredNow: 0, noPageNow: 0, newlyMeasured: 0, stayed: 0, worse: 0, lighter: 0, whyNotMeasured: null, ...over,
});
const issues = (...rules: RuleIssueChange[]) => draw(createElement(IssueChanges, { changes: { issues: rules } as CrawlChanges }));

/** What a row opens to */
const behind = (one: RuleIssueChange) => draw(createElement(IssueNumbers, { rule: one }));

describe('an issue still there for other broken addresses', () => {
  const addresses = { added: ['https://x.test/new'], gone: ['https://x.test/old'] };
  it('is on the row of its page, the new address red and nothing green', () => {
    const html = row({ kinds: ['issues-addresses'], issues: [{ ruleId: 'links-broken-internal', change: 'stayed', before: 'fail', after: 'fail', addresses }] });
    expect(html).toContain('x.test/new');
    expect(html).toContain('x.test/old');
    expect(html).toContain(RED);
    expect(html).not.toContain(GREEN);
  });

  it('is a change of the page, and in the list of checks', () => {
    const own = { ruleId: 'links-broken-internal', ruleName: 'L', categoryId: 'links', advisory: false, change: 'stayed', before: 'fail', after: 'fail', beforeMessage: 'm', afterMessage: 'm' } as const;
    const full = (over: Partial<PageIssueRow>): PageComparison => ({
      url: 'https://x.test/a', presence: 'both', kinds: [], before: null, after: null, contentEdited: false, facts: [], metrics: [], issues: [{ ...own, ...over }],
    });
    expect(changeCount(full({ addresses }))).toBe(1);
    expect(changeCount(full({ addresses: { added: [], gone: [] } }))).toBe(0);
    expect(draw(createElement(PageComparisonView, { page: full({ addresses }) }))).toContain('Still there, not the same addresses');
    const same = rule({ before: 3, after: 3, stayed: 3, addresses: { pages: 1, pagesWithAdded: 1, pagesUnknown: 0, added: 1, gone: 1, whyUnknown: null } });
    expect(issues(same)).toContain('>not the same addresses<');
    expect(behind(same)).toContain('Not the same addresses on 1 page that had it before too: 1 broken now, 1 no longer');
  });

  it('says how many more there are of which an older audit kept no name', () => {
    const unnamed = { added: ['https://x.test/new'], gone: [], addedUnnamed: 2, unknown: 'the later audit did not keep all of the addresses' };
    const html = row({ kinds: ['issues-addresses'], issues: [{ ruleId: 'images-broken', change: 'stayed', before: 'fail', after: 'fail', addresses: unnamed }] });
    expect(html).toContain('Broken now: at least 2 more, which ones is not stored');
    const listed = behind(rule({ before: 1, after: 1, stayed: 1, addresses: { pages: 1, pagesWithAdded: 1, pagesUnknown: 1, added: 1, gone: 0, addedUnnamed: 2, whyUnknown: unnamed.unknown } }));
    expect(listed).toContain('and at least 2 more broken now, not stored which');
  });
});

describe('issues, page by page', () => {
  it('has nothing green for issues that were not seen or not measured', () => {
    const unseen = rule({ before: 9, notMeasuredNow: 4, onGonePages: 3, onUnseenPages: 2, whyNotMeasured: 'The answer is from an earlier check' });
    const html = issues(unseen) + behind(unseen);
    expect(html).not.toContain(GREEN);
    expect(html).toContain('>some not measured this time<');
    expect(issues(rule({ before: 4, notMeasuredNow: 4 }))).toContain('>not measured this time<');
    expect(html).toContain('Not measured this time: The answer is from an earlier check');
    expect(issues(rule({ before: 1, resolved: 1 }))).toContain(GREEN);
  });

  it('says of an issue on an address that shows no page now that it is no longer checked, and has nothing green', () => {
    const gone = rule({ before: 1, notMeasuredNow: 1, noPageNow: 1 });
    const html = issues(gone) + behind(gone);
    expect(html).not.toContain(GREEN);
    expect(html).toContain('>no longer checked: the address shows no page now<');
    expect(html).not.toContain('>not measured this time<');
    expect(html).toContain('1 of them no longer checked: the address shows no page now, which fixes nothing');
    const counts = draw(createElement(ChangeCounts, { changes: { issues: [gone], pages: { kinds: {} }, siteFindings: [] } as unknown as CrawlChanges, more: 0, muted: false }));
    expect(counts.replace(/<[^>]*>/g, '')).toContain('1 no longer checked, not fixed');
    expect(counts).not.toContain(GREEN);
  });

  it('sets aside rules that moved only with pages coming and going', () => {
    const html = issues(rule({ before: 3, after: 3, stayed: 2, onUnseenPages: 1, onNewPages: 1 }));
    expect(html).toContain('No issue came or went');
    expect(html).toContain('Show 1 that moved only with');
  });
});

describe('one page in full', () => {
  const issue = (over: Partial<PageIssueRow>): PageIssueRow => ({
    ruleId: 'core-x', ruleName: 'X', categoryId: 'core', advisory: false, change: 'appeared', before: null, after: null, beforeMessage: null, afterMessage: null, ...over,
  });
  const view = (over: Partial<PageComparison>) =>
    draw(createElement(PageComparisonView, {
      page: { url: 'https://x.test/a', presence: 'both', kinds: [], before: null, after: null, contentEdited: false, facts: [], metrics: [], issues: [], ...over },
    }));

  const full = (over: Partial<PageComparison>) => ({ url: 'https://x.test/a', presence: 'both', kinds: [], before: null, after: null, contentEdited: false, facts: [], metrics: [], issues: [], ...over }) as PageComparison;
  const title = { fact: 'title', label: 'Title', before: 'a', after: 'b', state: 'changed' } as const;

  it('says of each what the same HTML explains, and of the rest nothing', () => {
    const sitemap = { fact: 'sitemap', label: 'In the sitemap', before: 'yes', after: 'no', state: 'changed' } as unknown as PageComparison['facts'][number];
    expect(measuredOnPage(full({ html: 'same', facts: [{ ...title, sameHtml: true }] }))).toBe('all');
    expect(measuredOnPage(full({ html: 'same', facts: [{ ...title, sameHtml: true }, sitemap] }))).toBe('some');
    expect(measuredOnPage(full({ html: 'same', facts: [sitemap] }))).toBeNull();
    // A check without an answer this time is no change beside it
    expect(measuredOnPage(full({ html: 'same', facts: [{ ...title, sameHtml: true }], issues: [issue({ change: 'not-measured-now', before: 'warn', after: 'not-measured' }), issue({ ruleId: 'core-y', change: 'measured-now', before: 'not-measured', after: 'warn' })] }))).toBe('all');
    const html = view({ html: 'same', facts: [{ ...title, sameHtml: true }, sitemap], metrics: [{ metric: 'images', label: 'Images', unit: 'count', before: 1, after: 9, state: 'changed', sameHtml: true }] as unknown as PageComparison['metrics'] });
    expect(html).toContain('The HTML is the same in both audits. For what is read from it alone, the page did not change; the measurement did.');
    expect(html).toContain('<td>HTML the same</td>');
    // A group with one real fix in it is a fix
    const resolved = issue({ change: 'resolved', before: 'fail', sameHtml: true });
    expect(view({ html: 'same', issues: [resolved] })).not.toContain(GREEN);
    expect(view({ html: 'same', issues: [resolved, issue({ ruleId: 'core-y', change: 'resolved', before: 'fail' })] })).toContain(GREEN);
  });

  it('does not doubt a change that is known: another answer, or a page only one audit has', () => {
    expect(measuredOnPage(full({ facts: [title] }))).toBe('unknown');
    expect(measuredOnPage(full({ html: 'changed', facts: [title] }))).toBeNull();
    expect(measuredOnPage(full({ presence: 'new', facts: [title] }))).toBeNull();
    expect(measuredOnPage(full({ kinds: ['status'], facts: [title] }))).toBeNull();
    // Edited words of an unknown page are said as before, beside the doubt
    const html = view({ contentEdited: true, facts: [title] });
    expect(html).toContain('The main content was edited.');
    expect(html).toContain('It is not known whether the page changed');
  });

  it('leaves a score its colour where a page came or a site file changed too', () => {
    const measured = rule({ before: 1, resolved: 1, sameHtml: { appeared: 0, resolved: 1, severity: 0, unknown: 0 } });
    const crawl = (kinds: object, siteFindings: object[] = []) => ({ issues: [measured], pages: { kinds: { new: 0, gone: 0, 'not-seen': 0, ...kinds } }, siteFindings }) as unknown as CrawlChanges;
    expect(onlyMeasurementMoved(crawl({}))).toBe(true);
    expect(onlyMeasurementMoved(crawl({ new: 1 }))).toBe(false);
    expect(onlyMeasurementMoved(crawl({}, [{ change: 'resolved' }]))).toBe(false);
  });

  it('says what is not compared and why, and never that it is the same', () => {
    const html = view({
      facts: [
        { fact: 'title', label: 'Title', before: null, after: null, state: 'not-compared', why: 'not stored' },
        { fact: 'h1', label: 'H1', before: 'h', after: 'h', state: 'same' },
      ],
      metrics: [{ metric: 'lcp_ms', label: 'Largest Contentful Paint', unit: 'ms', before: 1200, after: null, state: 'not-measured', why: 'not measured in the later crawl' }],
    });
    expect(html).toContain('Not compared: Title (not stored)');
    expect(html).toContain('Same in both: H1');
    expect(html).toContain('1,200 ms');
    expect(html).toContain('not measured');
  });

  // An audit of an older version has other facts, or none: the menu said "Changes 23" over "Nothing on the page itself changed"
  it('opens with the number the list of sections has, and says where the changes are', () => {
    const page = {
      url: 'https://x.test/a', presence: 'both', kinds: [], before: null, after: null, contentEdited: false,
      facts: [{ fact: 'h1', label: 'H1', before: 'h', after: 'h', state: 'same' }],
      metrics: [{ metric: 'words', label: 'Words', unit: null, before: 1, after: 9, state: 'changed' }],
      issues: [issue({ change: 'resolved', before: 'fail' }), issue({ ruleId: 'core-y', after: 'fail' }), issue({ ruleId: 'core-z', change: 'stayed', before: 'warn', after: 'warn' })],
    } as unknown as PageComparison;
    expect(changeCount(page)).toBe(3);
    expect(changeSum(page)).toBe('3 changes: none in the page itself, 2 in its issues, 1 in its numbers.');
    expect(changeSum({ ...page, facts: [] })).toBe('3 changes: the page itself not compared, 2 in its issues, 1 in its numbers.');
    const html = draw(createElement(PageComparisonView, { page }));
    expect(html).toContain('3 changes: none in the page itself');
    expect(html).not.toContain('Nothing on the page itself changed');
    expect(changeSum({ ...page, metrics: [], issues: [] })).toMatch(/^No change/);
  });

  it('shows a pass as a pass, and no page as no page', () => {
    expect(view({ issues: [issue({ change: 'resolved', before: 'fail' })] })).toContain('Passes');
    const gone = view({ issues: [issue({ change: 'gone', before: 'fail' })] });
    expect(gone).toContain('No page');
    expect(gone).not.toContain('Passes');
    expect(gone).not.toContain(GREEN);
  });
});

it('says why robots.txt was not compared', () => {
  const none = { total: 0, urls: [] };
  const site = {
    robots: { state: 'not-compared', why: 'the later crawl could not read it (HTTP 503)', lines: [], linesAdded: 0, linesRemoved: 0 },
    sitemap: { state: 'compared', before: 2, after: 2, added: none, removed: none },
  } as const;
  expect(robotsAnswer(site as never)).toBe('Not compared: the later crawl could not read it (HTTP 503).');
  expect(sitemapAnswer(site as never)).toBe('2 → 2 URLs, the same URLs');
});

it('draws no fall for a category that one of the two audits took no reading in', () => {
  const delta = (categoryId: string, categoryName: string, current: boolean) => ({ categoryId, categoryName, previousScore: 100, currentScore: 0, delta: -100, measured: { previous: true, current } });
  const comparison = { current: { auditId: 'b' }, previous: { auditId: 'a' }, categoryDeltas: [delta('legal', 'Legal', false), delta('core', 'Core', true)], scoringVersions: { previous: 5, current: 5 }, runDifferences: [], notices: [], comparable: true } as unknown as StoredComparison;
  const html = draw(createElement(CategoryPoints, { comparison, muted: false }));
  expect(html).toContain('Not measured in one of the two, so without a change: Legal.');
  expect(html.match(/Legal/g)).toHaveLength(1);
  expect(html).toContain('Core');
});

describe('the scores of the categories', () => {
  const comparison = (...categoryDeltas: object[]) => ({ current: { auditId: 'b' }, previous: { auditId: 'a' }, categoryDeltas, scoringVersions: { previous: 5, current: 5 }, runDifferences: [], notices: [], comparable: true }) as unknown as StoredComparison;
  const table = (...rows: object[]) => {
    // The table is closed at first: its state is the visit's
    const shown = draw(createElement(CategoryScores, { comparison: comparison(...rows), rows: rows as never, muted: false }));
    return shown.replace(/<span class="sr-only">/g, ' [').replace(/<[^>]*>/g, ' ');
  };
  const row = { categoryId: 'legal', categoryName: 'Legal', previousScore: 79, currentScore: 0, delta: -79 };

  it('says which of the two audits has none, in words that can be seen', () => {
    expect(table({ ...row, measured: { previous: true, current: false } })).toMatch(/79\s+not measured\s+–\s+\[not measured this time/);
    expect(table({ ...row, measured: { previous: false, current: true } })).toMatch(/not measured\s+0\s+–\s+\[not measured before/);
    expect(table({ ...row, measured: { previous: false, current: false } })).toContain('[not measured in either');
  });

  it('gives a gain that fixed nothing no colour, and says so', () => {
    const gain = { categoryId: 'links', categoryName: 'Links', previousScore: 60, currentScore: 85, delta: 25, measured: { previous: true, current: true } };
    const html = draw(createElement(CategoryPoints, { comparison: comparison({ ...gain, gainNotFixed: true }, { ...gain, categoryId: 'core', categoryName: 'Core' }), muted: false }));
    expect(html).toContain('No gain of Links is a fix');
    expect(html.match(/data-way="muted"/g)).toHaveLength(1);
    expect(html.match(/data-way="better"/g)).toHaveLength(1);
    expect(draw(createElement(CategoryScores, { comparison: comparison(), rows: [{ ...gain, gainNotFixed: true }], muted: false }))).not.toContain(GREEN);
  });
});

it('keeps a check whose pages were not seen out of Improved', () => {
  const change = (over: Partial<RuleChange>): RuleChange =>
    ({ ruleId: 'core-x', ruleName: 'X', categoryId: 'core', from: 'fail', to: 'pass', message: '', affectedPages: 0, totalPages: 1, ...over }) as RuleChange;
  const audit = { auditId: 'a', domain: 'x.test', startedAt: '2026-12-01T00:00:00Z', overallScore: 80, pagesAudited: 1, engineVersion: '9' };
  const data = {
    current: audit, previous: audit, scoreDelta: 0, categoryDeltas: [], engineChanged: false, scoringVersions: { previous: 5, current: 5 }, scoringModelChanged: false,
    comparable: false, runDifferences: [{ option: 'page limit', previous: '100', current: '500', material: false }],
    notices: [{ code: 'partial', material: true, message: 'The later audit was interrupted.' }],
    rules: { regressed: [], improved: [change({ fixed: false })], added: [], removed: [] },
  } as unknown as StoredComparison;
  const html = draw(createElement(ComparisonView, { comparison: { data, error: null, serverGone: false, stale: false, loading: false, reload: () => {} } }));
  expect(html).toContain('1 check: 1 not seen this time');
  const lists = draw(createElement(CheckChanges, { rules: data.rules, muted: false }));
  expect(lists).toContain('Not seen this time, not fixed (1)');
  expect(lists).not.toContain('Improved (');
  expect(checksAnswer({ ...data.rules, improved: [] })).toBe('none');
  expect(html).toContain('page limit');
  expect(html).toContain('The later audit was interrupted.');
});
