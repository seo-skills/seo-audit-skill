/**
 * Issues by folder, issue history and duplicate groups as the screens draw
 * them, from what the shared queries say of stored audits: what is opened and
 * read when, what a gap looks like, and what an audit cannot tell.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import { AuditsDatabase } from '../../src/storage/audits-db/index.js';
import { makeAuditResult, tempDatabase, type PageOutcome } from '../../src/storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../../src/storage/save-audit.js';
import { getRuleHistory, listAuditFolders, listDuplicateGroups } from '../../src/dashboard/site-views.js';
import type { AuditRunOptions } from '../../src/storage/types.js';
import type { AuditDuplicatesDto, AuditFoldersDto, FolderRow, HistoryAudit, RuleHistoryDto, RuleHistoryRow } from '../../electron/shared/ipc-types.js';
import { folderAddress, folderKey, foldersToRead, nextFolderSort, percent, treeRows, type Below } from '../lib/folder-tree.js';
import { apart, before, ceiling, historyLines, joined, readingsOf, sortLines, spoken } from '../lib/issue-history.js';
import { duplicatesAddress, kindCounts, reportedNotes, stateCounts } from '../lib/duplicates.js';
import { duplicatesHref, foldersHref, historyHref } from '../lib/site-view-links.js';
import { AuditMenu } from '../components/shell/AuditMenu.js';
import { headOf } from '../components/site-views/AuditScreen.js';
import { worthPlacing } from '../components/site-views/CheckPicker.js';
import { MemberTable } from '../components/site-views/GroupTable.js';
import { HistoryChart } from '../components/site-views/HistoryChart.js';
import { IssueTrend, IssueTrends, issueLinks } from '../components/site-views/IssueTrends.js';
import { PageGroups } from '../components/site-views/PageDuplicates.js';
import { Sparkline } from '../components/site-views/Sparkline.js';
import { FixQueue } from '../components/FixQueue.js';
import { RuleCard } from '../components/RuleCard.js';
import type { Fix } from '../lib/fixes.js';
import type { AuditResult, RuleResult } from '../../src/types.js';
import { Counted, FolderTable } from './FoldersPage.js';
import { CheckHistory, EveryCheck, HistoryNotes } from './IssueHistoryPage.js';
import { Groups } from './DuplicatesPage.js';

const draw = (element: ReactElement, at = '/') => renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [at] }, element));
const times = (html: string, what: string) => html.split(what).length - 1;
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const nothing = () => {};

const SHOP = 'https://shop.test';
const URLS = ['/', '/blog/news/a', '/blog/news/b', '/blog/tips/c', '/shop/x', '/shop/y'].map((one) => SHOP + one);
const RULE = 'core-title-unique';

const { db, cleanup } = tempDatabase();
afterAll(cleanup);

const crawl: AuditRunOptions = { crawl: true, maxPages: 100, concurrency: 3, timeout: 30_000, measureCwv: false, mobile: false, simulateInteraction: false, categories: [] };
interface Saved { day: number; status?: string; run?: Partial<AuditRunOptions>; urls?: string[]; other?: boolean }
function save(failing: string[], { day, status, run, urls = URLS, other }: Saved): string {
  const outcomes = (bad: string[]): PageOutcome[] => urls.map((pageUrl) => ({ pageUrl, status: bad.includes(pageUrl) ? 'fail' : 'pass' }));
  const saved = saveAuditToDatabase(
    makeAuditResult(URLS[0]!, { core: { ...(!other && { [RULE]: outcomes(failing) }), 'core-h1-present': outcomes(urls) } }),
    { db, run: { ...crawl, ...run } }
  );
  db.getDb().prepare('UPDATE audits SET started_at = ?, status = ? WHERE id = ?').run(new Date(Date.UTC(2026, 0, day, 12)).toISOString(), status ?? 'completed', saved.id);
  return saved.auditId;
}

describe('the folder tree', () => {
  let id: string;
  const read = (query = {}): AuditFoldersDto => listAuditFolders(db, id, query)!;
  const none: ReadonlyMap<string, Below> = new Map();
  beforeAll(() => {
    id = save(URLS.slice(1, 4), { day: 1 });
  });
  const opened = (...keys: string[]) => (row: FolderRow) => keys.includes(folderKey(row));
  const named = (rows: ReturnType<typeof treeRows>) => rows.map((row) => `${row.depth} ${row.type} ${row.type === 'folder' ? folderKey(row.row) : ''}`.trim());

  it('shows only what is opened, and asks for a folder once it is', () => {
    const { folders } = read();
    expect(named(treeRows(folders, none, opened(), false))).toEqual(['0 folder shop.test/']);
    // Its children came with the first answer; theirs did not
    const rows = treeRows(folders, none, opened('shop.test/', 'shop.test/blog'), false);
    expect(named(rows)).toEqual(['0 folder shop.test/', '1 folder shop.test/blog', '2 loading', '1 folder shop.test/shop', '1 here']);
    expect(foldersToRead(rows)).toEqual(['shop.test/blog']);
    // Folders closed again ask for nothing
    expect(foldersToRead(treeRows(folders, none, opened('shop.test/blog'), false))).toEqual([]);

    const blog = read({ folder: 'shop.test/blog' });
    const below = new Map<string, Below>([['shop.test/blog', { rows: blog.folders, total: blog.total }]]);
    const after = treeRows(folders, below, opened('shop.test/', 'shop.test/blog'), false);
    expect(named(after)).toEqual(['0 folder shop.test/', '1 folder shop.test/blog', '2 folder shop.test/blog/news', '2 folder shop.test/blog/tips', '1 folder shop.test/shop', '1 here']);
    expect(foldersToRead(after)).toEqual([]);
  });

  it('accounts for the pages in no folder below, and for the folders a filter leaves out', () => {
    const one = read({ ruleIds: [RULE] });
    const here = treeRows(one.folders, none, opened('shop.test/'), false).at(-1);
    expect(here).toMatchObject({ type: 'here', pages: 1, counts: { affectedPages: 0, scoredFails: 0, scoredWarnings: 0, advisoryFails: 0, advisoryWarnings: 0 } });
    const affected = read({ ruleIds: [RULE], affected: true });
    expect(named(treeRows(affected.folders, none, opened('shop.test/'), true))).toEqual(['0 folder shop.test/', '1 folder shop.test/blog', '1 clean']);
  });

  it('says a part of a long list is a part, and why a read failed', () => {
    const { folders } = read();
    const blog = read({ folder: 'shop.test/blog', limit: 1 });
    const part = treeRows(folders, new Map([['shop.test/blog', { rows: blog.folders, total: blog.total }]]), opened('shop.test/', 'shop.test/blog'), false);
    expect(part.find(({ type }) => type === 'more')).toMatchObject({ folder: 'shop.test/blog', shown: 1, total: 2 });
    const failed = treeRows(folders, new Map([['shop.test/blog', { error: 'database is locked' }]]), opened('shop.test/', 'shop.test/blog'), false);
    const html = draw(createElement(FolderTable, { auditId: id, rows: failed, sort: '-pages', one: false, issue: [], onSort: nothing, onToggle: nothing, onMore: nothing, onPick: nothing }));
    expect(html).toContain('database is locked');
    expect(html).toContain('Try again');
  });

  it('leads to the very pages it counted, with the issue where there is one', () => {
    const { folders } = read({ ruleIds: [RULE] });
    const html = draw(createElement(FolderTable, { auditId: id, rows: treeRows(folders, none, opened('shop.test/'), false), sort: '-affected', one: true, issue: [RULE], onSort: nothing, onToggle: nothing, onMore: nothing, onPick: nothing }));
    const links = [...html.matchAll(/href="([^"]+)"/g)].map(([, href]) => new URL(href!.replaceAll('&amp;', '&'), SHOP).searchParams.getAll('f'));
    expect(links).toEqual([['folder=shop.test/', `issue=${RULE}`], ['folder=shop.test/blog', `issue=${RULE}`], ['folder=shop.test/shop']]);
    expect(html).toContain('aria-expanded="true" aria-label="Folders in shop.test/"');
    expect(html).toMatch(/aria-sort="descending"><button[^>]*>With an issue/);
    // The checks of each folder are named only while more than one is counted
    expect(html).not.toContain('Checks on the most pages');
  });

  it('keeps the check, category, order and filter in the address', () => {
    expect(folderAddress(new URLSearchParams())).toMatchObject({ sort: '-pages', offset: 0, query: { affected: false } });
    expect(folderAddress(new URLSearchParams(foldersHref(id, { check: RULE, category: 'core' }).split('?')[1]))).toMatchObject({ check: RULE, category: 'core', sort: '-affected', query: { ruleIds: [RULE] } });
    expect(folderAddress(new URLSearchParams('category=core&affected=1&sort=name&from=50')).query).toEqual({ categories: ['core'], affected: true, sort: 'name' });
    expect(['pages', 'pages', 'name', 'name'].reduce<string[]>((all, column) => [...all, nextFolderSort(column as 'pages', all.at(-1) ?? '')], [])).toEqual(['-pages', 'pages', 'name', '-name']);
    expect([0, 0.001, 0.5, 0.999, 1].map(percent)).toEqual(['0%', '<1%', '50%', '99%', '100%']);
  });

  it('offers a check to look for, one on part of the pages and never on them all', () => {
    const checks = headOf(getRuleHistory(db, id, { limit: 1 })!).checks;
    expect(worthPlacing(checks.map((one) => (one.ruleId === RULE ? { ...one, fail: 3 } : one)))).toEqual([]);
    const wide = checks.map((one) => ({ ...one, fail: one.ruleId === RULE ? 40 : 95, warn: 0, checked: 100 }));
    expect(worthPlacing(wide).map(({ ruleId }) => ruleId)).toEqual([RULE]);
    expect(draw(createElement(Counted, { auditId: id, checks: wide, check: null, category: null, onPick: nothing }))).toContain('nearly every folder has an issue');
    const picked = draw(createElement(Counted, { auditId: id, checks: wide, check: RULE, category: null, onPick: nothing }));
    expect(text(picked)).toContain(': an issue on 40 of the 100 pages it measured');
    expect(picked).toContain(`href="${historyHref(id, RULE)}"`);
  });
});

describe('the history of an issue', () => {
  /** Days: 1 complete, 2 interrupted, 3 without the check, 4 other settings, 5 complete with fewer pages */
  let ids: string[];
  let history: RuleHistoryDto;
  let readings: ReturnType<typeof readingsOf>;
  beforeAll(() => {
    db.getDb().exec('DELETE FROM audits');
    ids = [
      save(URLS.slice(1, 5), { day: 1 }),
      save(URLS.slice(1, 2), { day: 2, status: 'interrupted', urls: URLS.slice(0, 2) }),
      save([], { day: 3, other: true }),
      save(URLS.slice(1, 4), { day: 4 }),
      save(URLS.slice(1, 4), { day: 5, run: { mobile: true } }),
      save(URLS.slice(1, 2), { day: 6, run: { mobile: true }, urls: URLS.slice(0, 4) }),
    ];
    history = getRuleHistory(db, ids.at(-1)!, { ruleIds: [RULE] })!;
    readings = readingsOf(history, history.rules[0]!);
  });

  it('says which audits its list does not have', () => {
    const say = (otherKind: number, partial: number) => renderToStaticMarkup(createElement(HistoryNotes, { history: { ...history, leftOut: { otherKind, partial } } })).match(/Not in this list: [^<]*/)?.[0];
    expect([say(0, 0), say(0, 2), say(1, 0), say(1200, 3)]).toEqual([undefined, 'Not in this list: 2 interrupted.', 'Not in this list: 1 audit of a single page.', 'Not in this list: 1,200 audits of a single page, 3 interrupted.']);
  });

  it('has null where there is no reading, and joins no line across one', () => {
    expect(readings.map(({ affected }) => affected)).toEqual([4, 1, null, 3, 3, 1]);
    expect(spoken(readings)).toBe('4, 1 (interrupted), no reading, 3, 3, 1');
    expect(joined(readings)[0]).toEqual([0]);
    expect(joined(readings).flat()).not.toContain(1);
    expect(joined(readings).flat()).not.toContain(2);
  });

  it('draws a gap as a gap, an interrupted audit apart from the line, and neither as 0', () => {
    const small = draw(createElement(Sparkline, { readings }));
    expect(small).toContain('no reading');
    expect(times(small, 'data-partial')).toBe(1);
    expect(times(small, 'NaN')).toBe(0);
    const chart = draw(createElement(HistoryChart, { readings, by: 'pages' }));
    expect(times(chart, 'chart-unknown')).toBe(1);
    expect(text(chart).match(/\d part\b/g)).toHaveLength(1);
    // Every audit is a way to its report, the one without a reading too
    for (const id of ids) expect(chart).toContain(`href="/audits/${id}"`);
    expect([times(chart, 'data-tone="fail"'), times(chart, 'data-tone="warn"')]).toEqual([5, 0]);
    expect(chart).toContain('not measured');
    expect(chart).not.toContain('NaN');
  });

  it('says where other settings make another measure, not at an interrupted audit', () => {
    const material = readings.map(({ audit }) => apart(audit));
    expect(material[1]).toBe(false);
    const html = draw(createElement(CheckHistory, { auditId: ids.at(-1)!, history, readings, ruleId: RULE, by: 'pages' }));
    if (material.some(Boolean)) expect(html).toContain('From these audits on the numbers do not compare with those before');
    expect(joined(readings)).toEqual(material[4] ? [[0], [3], [4, 5]] : [[0], [3, 4, 5]]);
  });

  it('holds an audit against the completed one before it, never against an interrupted one', () => {
    expect(before(readings, 0)).toBeNull();
    expect(readings[2]!.audit.since!.auditId).toBe(ids[0]);
    // That one did not run the check, so there is no number to take away
    expect(before(readings, 3)).toBeNull();
    expect(before(readings, 5)!.audit.auditId).toBe(ids[4]);
  });

  it('never calls a lower count fixed, says what was not checked, and points at Compare', () => {
    const html = draw(createElement(CheckHistory, { auditId: ids.at(-1)!, history, readings, ruleId: RULE, by: 'pages' }));
    const words = text(html);
    expect(words).toContain('−2 pages');
    expect(words).toContain('2 of its pages not checked this time');
    expect(words).toContain('is not the same as pages fixed');
    expect(words.replace('is not the same as pages fixed', '')).not.toMatch(/fixed|resolved|improved/i);
    expect(html).toContain(`/compare/${ids[5]}/${ids[4]}?rule=${RULE}`);
    expect(words).toContain('Interrupted after 2 pages: a part of the site');
    expect(words).toContain('This audit did not run the check');
  });

  it('lists every check with what it is held against, ordered by any of it', () => {
    const all = getRuleHistory(db, ids[5]!, { affected: true })!;
    expect(sortLines(historyLines(all), '-now').map(({ rule, change }) => [rule.ruleId, change])).toEqual([['core-h1-present', -2], [RULE, -2]]);
    expect(sortLines(historyLines(all), 'name').map(({ rule }) => rule.ruleId)).toHaveLength(2);
    const html = draw(createElement(EveryCheck, { auditId: ids[5]!, history: all, params: new URLSearchParams('q=TITLE'), onChange: nothing }));
    expect(html).toContain(`href="${historyHref(ids[5]!, RULE)}"`);
    expect(html).not.toContain('core-h1-present');
    expect(draw(createElement(EveryCheck, { auditId: ids[5]!, history: all, params: new URLSearchParams('q=zzz'), onChange: nothing }))).toContain('No check matches');
  });

  it('takes no difference for an interrupted audit: a part of the site is not fewer pages', () => {
    const cut = getRuleHistory(db, ids[1]!, { affected: true })!;
    const title = historyLines(cut).find(({ rule }) => rule.ruleId === RULE)!;
    expect([title.before!.affected, title.now.affected, title.change]).toEqual([4, 1, null]);
    const html = draw(createElement(EveryCheck, { auditId: ids[1]!, history: cut, params: new URLSearchParams(), onChange: nothing }));
    expect(html).toContain('This audit was interrupted');
    expect(html).not.toContain('−3');
    expect(text(draw(createElement(EveryCheck, { auditId: ids[0]!, history: getRuleHistory(db, ids[0]!)!, params: new URLSearchParams(), onChange: nothing })))).toContain('This is the first stored crawl of shop.test.');
  });

  it('puts a line without a number last, whichever way it is ordered', () => {
    const line = (name: string, affected: number | null) => ({ rule: { ruleName: name, ruleId: name } as RuleHistoryRow, readings: [], now: { affected } as never, before: null, change: null });
    const lines = [line('a', null), line('b', 1), line('c', 5)];
    expect(sortLines(lines, '-now').map(({ rule }) => rule.ruleId)).toEqual(['c', 'b', 'a']);
    expect(sortLines(lines, 'now').map(({ rule }) => rule.ruleId)).toEqual(['b', 'c', 'a']);
  });

  it('has a scale that ends on a round number', () => {
    expect([0, 1, 3, 899, 1172, 4999].map(ceiling)).toEqual([4, 2, 4, 1000, 2000, 5000]);
  });
});

describe('a check on the report', () => {
  const fix = { ruleId: RULE, name: 'Title Uniqueness', headline: 'Write one title a page', rest: '', howTo: 'Write one title a page.', message: 'Duplicate title', description: '', messageFrom: null, status: 'fail', categoryName: 'Core', categoryId: 'core', points: 1, affectedPages: 3, measuredPages: 6, samples: [], advisory: false } as unknown as Fix;
  const queue = createElement(FixQueue, { fixes: [fix], result: { url: SHOP } as AuditResult, crawl: true, auditId: 'now', capped: false, category: null, totalMissing: 1, onClearCategory: nothing, onReveal: nothing } as never);
  const audits = ['then', 'now'].map((auditId) => ({ auditId, startedAt: '2026-01-01T00:00:00Z', partial: false, since: null, crawl: true, pages: 6 }) as unknown as HistoryAudit);
  const history = { domain: 'shop.test', audits, rules: [{ ruleId: RULE, ruleName: 'Title Uniqueness', categoryId: 'core', fail: [4, 3], warn: [0, 0], checked: [6, 6], share: [0.67, 0.5] }], leftOut: { otherKind: 0, partial: 0 } } as unknown as RuleHistoryDto;
  const within = (child: ReactElement, of: RuleHistoryDto | null, isCrawl = true) => createElement(IssueTrends, { auditId: 'now', crawl: isCrawl, history: of, children: child });

  it('has a sparkline in the queue and on its card, and leads to its screen, its folders and its history', () => {
    const html = draw(within(queue, history), `/?open=${RULE}`);
    expect(html).toContain('>Trend</th>');
    expect(html).toContain('Pages, audit by audit: 4, 3');
    for (const to of [`/audits/now/issues/${RULE}`, `/audits/now/folders?check=${RULE}`, `/audits/now/history?check=${RULE}`]) expect(html).toContain(`href="${to}"`);
    const card = draw(within(createElement(RuleCard, { rule: { ruleId: RULE, status: 'fail', message: 'x', score: 0 } as RuleResult, pagesHref: '/p' }), history));
    expect(card).toContain('Pages, audit by audit: 4, 3');
    expect(card).toContain('Where is this?');
    expect(card).toContain('Every page with this issue');
  });

  it('has no trend column on a first audit or before the history is read', () => {
    for (const of of [null, { ...history, audits: audits.slice(1) }]) expect(draw(within(queue, of))).not.toContain('Trend');
    expect(draw(queue)).not.toContain('Trend');
    expect(draw(within(createElement(IssueTrend, { ruleId: 'core-other', name: 'Other' }), history))).toBe('');
  });

  it('says where and which duplicates only of a crawl', () => {
    expect(issueLinks({ auditId: 'now', crawl: true }, RULE).map(({ label }) => label)).toEqual(['Where is this?', 'Groups of duplicates', 'Its history']);
    expect(issueLinks({ auditId: 'now', crawl: true }, 'core-h1-present').map(({ label }) => label)).toEqual(['Where is this?', 'Its history']);
    expect(issueLinks({ auditId: 'now', crawl: false }, RULE).map(({ label }) => label)).toEqual(['Its history']);
    expect(issueLinks(null, RULE)).toEqual([]);
    const nav = (isCrawl: boolean) => text(draw(createElement(AuditMenu, { auditId: 'now', current: 'report', crawl: isCrawl }))).trim();
    expect(nav(true)).toBe('Report Overview All pages All links All files By folder Duplicate groups Issue history Compare');
    expect(nav(false)).toBe('Report All pages All links All files Issue history Compare');
  });
});

describe('duplicate groups', () => {
  const states = (open: number, canonicalised: number, rest = 0) => ({ open, canonicalised, 'not-competing': rest, unknown: 0 });
  const kind = (name: string, label: string, of: ReturnType<typeof states>, more = {}) => {
    const groups = Object.values(of).reduce((sum, one) => sum + one, 0);
    return { kind: name, label, ruleId: `rule-${name}`, unavailable: null, groups, pages: groups * 2, openGroups: of.open, openPages: of.open * 2, states: of, reportedRedirects: 0, reportedAlone: 0, ...more };
  };
  const member = (url: string, more = {}) => ({ url, statusCode: 200, indexability: 'indexable', canonical: url, outside: null, inlinks: 3, redirectsHere: 0, similarity: null, ...more });
  const group = (id: string, state: string, more = {}) => ({ id, kind: 'title', value: `Shared ${id}`, size: 2, competing: state === 'open' ? 2 : 1, state, identical: true, canonicalTarget: null, members: [member(`${SHOP}/${id}`)], ...more });
  const answer = {
    auditId: 'now', stored: true, notice: null, total: 3,
    kinds: [kind('content', 'Same content', states(0, 0), { unavailable: 'Not stored for this audit: it did not run content-duplicate-exact.' }), kind('title', 'Same title', states(1, 1), { reportedRedirects: 34, reportedAlone: 1 }), kind('h1', 'Same H1', states(1, 0))],
    groups: [group('a', 'open'), group('b', 'canonicalised', { canonicalTarget: `${SHOP}/main` }), group('c', 'open', { kind: 'near', value: null, size: 3 })],
  } as unknown as AuditDuplicatesDto;
  const page = (of: AuditDuplicatesDto, at = '/') => draw(createElement(Groups, { answer: of }), at);

  it('counts each kind in the state chosen, and each state of the kind chosen', () => {
    expect(kindCounts(answer.kinds, null).map(({ groups }) => groups)).toEqual([3, null, 2, 1]);
    expect(kindCounts(answer.kinds, 'canonicalised').map(({ groups }) => groups)).toEqual([1, null, 1, 0]);
    expect(stateCounts(answer.kinds, 'title', null).map(({ label, groups }) => [label, groups])).toEqual([['All', 2], ['Open', 1], ['Settled by a canonical', 1]]);
    // The state chosen stays, so it can be taken off
    expect(stateCounts(answer.kinds, 'h1', 'canonicalised').map(({ groups }) => groups)).toEqual([1, 1, 0]);
  });

  it('takes the filters from the address, and leaves out what it does not know', () => {
    expect(duplicatesAddress(new URLSearchParams('kind=title&state=open&q=shoe&url=u&from=50&open=x'))).toMatchObject({ offset: 50, open: 'x', query: { kinds: ['title'], state: 'open', search: 'shoe', url: 'u' } });
    expect(duplicatesAddress(new URLSearchParams('kind=body&state=toString')).query).toEqual({});
    expect(duplicatesHref('now', { url: `${SHOP}/?a=1&b=2`, open: 'g' })).toBe('/audits/now/duplicates?url=https%3A%2F%2Fshop.test%2F%3Fa%3D1%26b%3D2&open=g');
    const html = page(answer, '/?kind=title&state=open&url=https://shop.test/a');
    expect(html).toMatch(/selected=""[^>]*>Same title/);
    expect(html).toMatch(/selected=""[^>]*>Open/);
    expect(html).toContain('Remove the filter: groups with https://shop.test/a');
    // Counts are of the whole audit: none beside a list of one page's groups
    expect(html).toMatch(/>Same title<\/option>/);
    expect(page(answer, '/?kind=title')).toMatch(/>Same title 2</);
  });

  it('says a state in words, and where a canonical points', () => {
    const words = text(page(answer));
    expect(words).toContain('3 groups, 2 of them open, open ones first'.replace(' ,', ','));
    expect(words).toContain('Settled by a canonical');
    expect(words).toContain(`→ ${SHOP}/main`);
    expect(words).toContain('all can be indexed');
    expect(words).toContain('2 can be indexed');
    // A group without a text of its own is called by its first page
    expect(words).toContain(`${SHOP}/c and 2 more`);
  });

  it('says what a kind cannot tell, and why a check counts more', () => {
    const words = text(page(answer));
    expect(words).toContain('Same content : Not stored for this audit'.replace(' :', ':'));
    expect(reportedNotes(answer.kinds)).toEqual(['rule-title also counts 34 URLs that only redirect, and 1 page whose only double is such a URL']);
    expect(words).toContain('also counts 34 URLs that only redirect');
  });

  it('gives the reason in place of a list when nothing is known, and a way out when nothing matches', () => {
    const single = page({ ...answer, stored: false, total: 0, groups: [], kinds: answer.kinds.map((one) => ({ ...one, unavailable: 'Duplicates need a crawl.' })) });
    expect(text(single).trim()).toBe('Duplicates need a crawl.');
    expect(page({ ...answer, total: 0, groups: [] }, '/?kind=title&q=zzz')).toContain('Show every group');
    expect(page({ ...answer, total: 0, groups: [] })).toContain('No page of this audit is a duplicate of another.');
  });

  it('shows each page with its status, indexability, canonical, inlinks and similarity', () => {
    const html = draw(createElement(MemberTable, { auditId: 'now', near: true, members: [member(`${SHOP}/a`, { similarity: 0.86, redirectsHere: 2 }), member(`${SHOP}/b`, { indexability: 'canonicalised', canonical: `${SHOP}/a`, inlinks: null })] as never }));
    const words = text(html);
    expect(words).toContain('86%');
    expect(words).toContain('2 URLs redirect here');
    expect(words).toContain('itself');
    expect(words).toContain('Canonical elsewhere');
    expect(times(html, 'title="Not stored"')).toBe(2);
  });

  it('lists the groups a page is in, and does not say "none" where it is not known', () => {
    const html = draw(createElement(PageGroups, { answer, url: `${SHOP}/a` }));
    expect(html).toContain('Same title');
    expect(html).toContain('as 1 other page');
    expect(html).toContain(`href="${duplicatesHref('now', { url: `${SHOP}/a`, open: 'a' }).replace('&', '&amp;')}"`);
    expect(draw(createElement(PageGroups, { answer: { ...answer, groups: [] }, url: 'u' }))).toContain('not told for same content');
    expect(draw(createElement(PageGroups, { answer: { ...answer, stored: false, groups: [] }, url: 'u' }))).toContain('is not known');
  });
});

describe('an audit stored by 8.1.0', () => {
  const dir = fs.mkdtempSync(path.join(path.dirname(db.path), 'old-'));
  const file = path.join(dir, 'old.db');
  fs.writeFileSync(file, zlib.gunzipSync(fs.readFileSync(new URL('../../src/storage/audits-db/fixtures/audits-8.1.0.db.gz', import.meta.url))));
  const old = AuditsDatabase.open(file);
  afterAll(() => old.close());

  it('is drawn with what it kept: unknown states are not "open", unknown numbers not 0', () => {
    const [{ id }] = old.getDb().prepare('SELECT audit_id AS id FROM audits ORDER BY pages_audited DESC, started_at DESC, id DESC').all() as [{ id: string }];
    const folders = listAuditFolders(old, id)!;
    expect(folders.notice).toContain('kept only the results');
    expect(treeRows(folders.folders, new Map(), () => true, false).length).toBeGreaterThan(0);
    const duplicates = listDuplicateGroups(old, id)!;
    const words = text(draw(createElement(Groups, { answer: duplicates })));
    expect(words).toContain('Which are open is not known');
    if (duplicates.groups.length > 0) expect(words).toContain('Not known');
    expect(words).not.toContain('can be indexed');
    const history = getRuleHistory(old, id, { affected: true })!;
    expect(draw(createElement(EveryCheck, { auditId: id, history, params: new URLSearchParams(), onChange: nothing }))).not.toContain('NaN');
  });
});
