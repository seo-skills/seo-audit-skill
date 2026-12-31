/**
 * Issues by folder, an issue's history and duplicate groups: what each says
 * about a crawl of two hosts, an interrupted one and one from 8.1.0, and that
 * the command line and the API give the same answer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parse } from 'csv-parse/sync';
import '../rules/loader.js';
import { AuditsDatabase } from '../storage/audits-db/index.js';
import { makeAuditResult, tempDatabase, type PageOutcome, type RuleSpec } from '../storage/audits-db/test-fixtures.js';
import { inFolder, parseFolder, placeOf, type DuplicateGroup, type FolderQuery, type FolderRow } from '../storage/audits-db/site-views-model.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import type { AuditRunOptions } from '../storage/types.js';
import type { PageRecord } from '../site/page-record.js';
import { compareStored } from './comparison.js';
import { createServer } from './server.js';
import { createSiteViewRoutes } from './site-views-api.js';
import { flatFolders, getRuleHistory, getSiteRuleHistory, listAuditFolders, listDuplicateGroups, ruleHistoryCsv, type HistoryAudit } from './site-views.js';
import { listAuditPages } from './pages.js';

const shared = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock('../storage/index.js', async (original) => ({
  ...(await original<typeof import('../storage/index.js')>()),
  getAuditsDatabase: () => shared.db,
  closeAuditsDatabase: () => {},
}));
const { runDuplicates, runFolders, sparkline } = await import('../commands/site-views.js');
const { runCompare } = await import('../commands/compare.js');

const SHOP = 'https://shop.test';
const HELP = 'https://help.shop.test';

function record(position: number, url: string, facts: Partial<PageRecord> = {}): PageRecord {
  return {
    position, url, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null,
    contentType: 'text/html', depth: 1, indexability: 'indexable', indexabilityReason: null, nofollow: false,
    title: `Title ${url}`, description: `About ${url}`, h1: `H1 ${url}`, canonical: null, lang: 'en', pageKind: null, wordCount: 400,
    responseMs: 100, sizeBytes: 1000, images: 0, inlinks: 1, outlinks: 1, externalLinks: 0, inSitemap: true, contentHash: `c${url}`, mainHash: null,
    render: 'off', lcpMs: null, cls: null, inpMs: null, fcpMs: null, ttfbMs: null, tbtMs: null, domNodes: null, metrics: {}, ...facts,
  };
}

const TWIN = { title: 'Twin  shoes', contentHash: 'twin' };
const canonical = (url: string): Partial<PageRecord> => ({ indexability: 'canonicalised', canonical: url });
const PAGES: PageRecord[] = [
  record(0, `${SHOP}/`),
  record(1, `${SHOP}/blog`, { inlinks: 9 }),
  record(2, `${SHOP}/blog/?page=2`),
  record(3, `${SHOP}/blog/news/a`, { ...TWIN, inlinks: 2 }),
  record(4, `${SHOP}/blog/news/b`, { ...TWIN, title: 'twin shoes', inlinks: 7 }),
  record(5, `${SHOP}/blog/tips/c`),
  record(6, `${SHOP}/old`, { ...TWIN, title: `Title ${SHOP}/blog/tips/c`, contentHash: `c${SHOP}/blog/tips/c`, firstStatus: 301, redirects: 1, finalUrl: `${SHOP}/blog/tips/c`, redirectTarget: `${SHOP}/blog/tips/c` }),
  record(7, `${SHOP}/dead`, { state: 'error', statusCode: 0, firstStatus: 0, error: 'timed out', indexability: 'error', title: null, h1: null, description: null, contentHash: null }),
  // Settled by a canonical, and out of the index
  record(8, `${HELP}/red`, { h1: 'Shoe', canonical: `${HELP}/red` }),
  record(9, `${HELP}/red-2`, { h1: 'Shoe', ...canonical(`${HELP}/red`) }),
  record(10, `${HELP}/x`, { description: 'Same words', indexability: 'noindex' }),
  record(11, `${HELP}/y`, { description: 'Same words' }),
];
const AUDITED = PAGES.filter(({ state }) => state === 'audited').map(({ url }) => url);
const everyPage = (issues: Record<string, PageOutcome['status']>, rest: PageOutcome['status'] = 'pass', urls = AUDITED): PageOutcome[] =>
  urls.map((pageUrl) => ({ pageUrl, status: issues[pageUrl] ?? rest, ...((issues[pageUrl] ?? rest) === 'not-measured' && { weight: 0 }) }));

const RULES: RuleSpec = {
  core: {
    'core-title-unique': everyPage({ [`${SHOP}/blog/news/a`]: 'fail', [`${SHOP}/blog/news/b`]: 'fail', [`${SHOP}/blog/tips/c`]: 'fail', [`${SHOP}/old`]: 'fail' }),
    'core-h1-present': everyPage({ [`${HELP}/x`]: 'warn', [`${SHOP}/blog/news/a`]: 'warn' }),
  },
  content: { 'content-duplicate-near': everyPage({ [`${SHOP}/blog/news/a`]: 'fail', [`${SHOP}/blog/tips/c`]: 'warn' }) },
  perf: { 'cwv-lcp': everyPage({}, 'not-measured') },
};
/** What the near-duplicate check says about each page it reports */
const NEAR: Record<string, Record<string, unknown>> = {
  [`${SHOP}/blog/news/a`]: { similarUrls: [`${SHOP}/blog/news/b`, `${SHOP}/blog/tips/c`], similarities: [1, 0.86], mostSimilarUrl: `${SHOP}/blog/news/b`, highestSimilarity: 1 },
  [`${SHOP}/blog/tips/c`]: { similarUrls: [`${SHOP}/blog/news/a`], similarities: [0.86], mostSimilarUrl: `${SHOP}/blog/news/a`, highestSimilarity: 0.86 },
};

let db: AuditsDatabase;
let cleanup: () => void;
let auditId: string;

function save(spec: RuleSpec, options: { pages?: PageRecord[]; day?: number; status?: string; run?: AuditRunOptions } = {}): string {
  const result = makeAuditResult(`${SHOP}/`, spec);
  for (const category of result.categoryResults) {
    for (const one of category.results) {
      const page = (one.details as { pageUrl: string }).pageUrl;
      if (one.ruleId === 'content-duplicate-near' && NEAR[page]) one.details = { pageUrl: page, ...NEAR[page] };
    }
  }
  const saved = saveAuditToDatabase(result, { db, ...(options.pages && { pages: options.pages }), ...(options.run && { run: options.run }) });
  const set = (column: string, value: unknown) => db.getDb().prepare(`UPDATE audits SET ${column} = ? WHERE id = ?`).run(value, saved.id);
  if (options.day !== undefined) set('started_at', new Date(Date.UTC(2026, 0, options.day)).toISOString());
  if (options.status) set('status', options.status);
  return saved.auditId;
}

beforeEach(() => {
  ({ db, cleanup } = tempDatabase());
  shared.db = db;
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  cleanup();
});

const brief = (rows: readonly FolderRow[]) => rows.map((row) => [row.level === 0 ? row.host : row.path, row.pages, row.affectedPages]);

describe('a folder', () => {
  it('is the same place with or without a slash, a query or a fragment', () => {
    for (const url of ['/blog', '/blog/', '/blog?page=2', '//blog//', '/blog#top']) expect(placeOf(`${SHOP}${url}`), url).toEqual({ host: 'shop.test', segments: ['blog'] });
    expect(placeOf('nonsense')).toBeNull();
  });

  it('holds its own address and all below, and no neighbour with a longer name', () => {
    const blog = parseFolder('https://shop.test/blog/');
    expect(['/blog', '/blog/a/b', '/blogs', '/', '/Blog/a'].map((url) => inFolder(`${SHOP}${url}`, blog))).toEqual([true, true, false, false, false]);
    expect(inFolder(`${HELP}/blog/a`, blog)).toBe(false);
    expect(inFolder(`${HELP}/blog/a`, parseFolder('/blog'))).toBe(true);
    expect(inFolder(`${SHOP}/%C3%BCr%C3%BCn/1`, parseFolder('/ürün'))).toBe(true);
  });
});

describe('issues by folder', () => {
  const folders = (query: FolderQuery = {}) => listAuditFolders(db, auditId, query)!;
  beforeEach(() => {
    auditId = save(RULES, { pages: PAGES });
  });

  it('starts at the hosts with their first folders, and names no page a folder', () => {
    const answer = folders();
    expect(answer.notice).toBeNull();
    expect(brief(answer.folders)).toEqual([['shop.test', 8, 4], ['help.shop.test', 4, 1]]);
    const [shop, help] = answer.folders as [FolderRow, FolderRow];
    expect(brief(shop.children!)).toEqual([['/blog', 5, 3]]);
    expect(help.children).toEqual([]);
    // The URL that gave no answer is a page of the crawl no check ran on
    expect(shop).toMatchObject({ checkedPages: 7, directPages: 3, folders: 1, failPages: 4, warnPages: 2, fails: 5, warnings: 2 });
    // The level below was not asked for, which is not the same as empty
    expect(shop.children![0]).toMatchObject({ directPages: 2, folders: 2, children: null });
    expect(shop.topRules[0]).toMatchObject({ ruleId: 'core-title-unique', failPages: 4, warnPages: 0, categoryId: 'core' });
  });

  it('keeps what advisory checks found apart, with every check and with one chosen', () => {
    const counts = ({ fails, warnings, scoredFails, scoredWarnings, advisoryFails, advisoryWarnings }: FolderRow) => [fails, warnings, scoredFails, scoredWarnings, advisoryFails, advisoryWarnings];
    db.getDb().prepare("UPDATE audit_rules SET advisory = 1 WHERE rule_id = 'content-duplicate-near'").run();
    const [shop] = folders().folders as [FolderRow];
    expect(counts(shop)).toEqual([5, 2, 4, 1, 1, 1]);
    // The folders below and the page list add up to the same
    expect(counts(shop.children![0]!)).toEqual([4, 2, 3, 1, 1, 1]);
    const pages = listAuditPages(db, auditId, { filters: ['host=shop.test'], limit: -1 })!.rows;
    const sum = (name: string) => pages.reduce((all, row) => all + Number(row[name]), 0);
    expect(['fails', 'warnings', 'scored_fails', 'scored_warnings', 'advisory_fails', 'advisory_warnings'].map(sum)).toEqual(counts(shop));
    expect(counts(folders({ ruleIds: ['content-duplicate-near'] }).folders[0]!)).toEqual([1, 1, 0, 0, 1, 1]);
    expect(counts(folders({ ruleIds: ['core-title-unique'] }).folders[0]!)).toEqual([4, 0, 4, 0, 0, 0]);
    expect(folders({ sort: '-scored_fails' }).folders.map(({ host }) => host)).toEqual(['shop.test', 'help.shop.test']);
  });

  it('opens one folder, and sums up to what a deeper read gives', () => {
    const answer = folders({ folder: 'shop.test/blog' });
    expect(brief([answer.parent!])).toEqual([['/blog', 5, 3]]);
    expect(brief(answer.folders)).toEqual([['/blog/news', 2, 2], ['/blog/tips', 1, 1]]);
    const deep = flatFolders(folders({ depth: 20 }).folders);
    expect(brief(deep.filter(({ level }) => level === 2))).toEqual(brief(answer.folders));
  });

  it('counts one check, or one category, alone', () => {
    expect(brief(folders({ ruleIds: ['core-h1-present'], depth: 1 }).folders)).toEqual([['help.shop.test', 4, 1], ['shop.test', 8, 1]]);
    // Asked about by name, a check that measured nothing must not read as "all fine"
    expect(folders({ ruleIds: ['cwv-lcp'] }).notice).toBe('No page was measured by cwv-lcp: no issue there does not mean the pages are fine.');
    const affected = folders({ categories: ['content'], affected: true, depth: 20 });
    expect(brief(affected.folders)).toEqual([['shop.test', 8, 2]]);
    expect(flatFolders(affected.folders).flatMap(({ topRules }) => topRules).every(({ categoryId }) => categoryId === 'content')).toBe(true);
  });

  it('sorts, and slices the outermost list', () => {
    expect(brief(folders({ sort: 'pages', depth: 1 }).folders).map(([name]) => name)).toEqual(['help.shop.test', 'shop.test']);
    expect(folders({ limit: 1, offset: 1 })).toMatchObject({ total: 2, folders: [{ host: 'help.shop.test' }] });
  });

  it('refuses a folder, check, category or order there is none of', () => {
    for (const query of [{ folder: 'shop.test/shop' }, { folder: 'other.test' }, { ruleIds: ['core-nothing'] }, { categories: ['cor'] }, { sort: 'size' }]) {
      expect(() => folders(query), JSON.stringify(query)).toThrow(expect.objectContaining({ name: 'PageQueryError' }));
    }
    expect(listAuditFolders(db, '2020-01-01-aaaaaa')).toBeNull();
  });

  it('lists the very pages it counted, through the page list', () => {
    for (const row of flatFolders(folders({ depth: 20 }).folders)) {
      const filters = [`folder=${row.host}${row.path}`];
      expect(listAuditPages(db, auditId, { filters })!.total, filters[0]).toBe(row.pages);
    }
    expect(listAuditPages(db, auditId, { filters: ['folder=/blog', 'issue=core-title-unique'] })!.total).toBe(3);
  });

  it('says an interrupted audit is part of a site', () => {
    const cut = save(RULES, { pages: PAGES, status: 'interrupted' });
    expect(listAuditFolders(db, cut)!.notice).toContain('was interrupted');
  });
});

describe('the history of an issue', () => {
  const crawl: AuditRunOptions = { crawl: true, maxPages: 100, concurrency: 3, timeout: 30_000, measureCwv: false, mobile: false, simulateInteraction: false, categories: [] };
  const read = (urls: string[]) => PAGES.filter(({ url }) => urls.includes(url));
  const on = (fails: string[], urls = AUDITED) => ({ core: { 'core-title-unique': everyPage(Object.fromEntries(fails.map((url) => [url, 'fail' as const])), 'pass', urls) } });

  it('has a count per audit, null where there is no reading', () => {
    const ids = [
      save({ perf: { 'cwv-lcp': everyPage({}) } }, { day: 1, run: crawl }),
      save(on(AUDITED.slice(0, 2)), { day: 2, run: crawl }),
      save({ core: { 'core-title-unique': everyPage({}, 'not-measured') } }, { day: 3, run: crawl }),
      save(on([]), { day: 4, run: crawl }),
    ];
    const history = getRuleHistory(db, ids[3]!, { ruleIds: ['core-title-unique'] })!;
    expect(history.audits.map((audit) => audit.auditId)).toEqual(ids);
    const n = AUDITED.length;
    expect(history.rules).toMatchObject([{ fail: [null, 2, null, 0], warn: [null, 0, null, 0], checked: [null, n, 0, n], share: [null, Math.round((2 / n) * 10_000) / 10_000, null, 0] }]);
    // Up to the audit asked for, never past it
    expect(getRuleHistory(db, ids[1]!)!.audits).toHaveLength(2);
    // Every check of the latest audit in one call, or only those with an issue
    expect(getSiteRuleHistory(db, 'shop.test')!.rules.map(({ ruleId }) => ruleId)).toEqual(['core-title-unique']);
    expect(getRuleHistory(db, ids[0]!, { affected: true })!.rules).toEqual([]);
  });

  it('holds an audit against the one Compare takes, past a crawl that read far less', () => {
    const first = save(on([]), { day: 1, run: crawl, pages: read(AUDITED) });
    const cut = save(on([], AUDITED.slice(0, 1)), { day: 2, run: crawl, pages: read(AUDITED.slice(0, 1)) });
    const last = save(on([]), { day: 3, run: crawl, pages: read(AUDITED) });
    const { audits } = getRuleHistory(db, last)!;
    expect(audits.map(({ since }) => since?.auditId ?? null)).toEqual([null, first, first]);
    expect(audits[2]!.since!.auditId).toBe(compareStored(db, last)!.previous.auditId);
    expect(audits[2]!.since!.notices).toContainEqual(expect.objectContaining({ code: 'passed-over', message: expect.stringContaining(cut) }));
    // The short one itself may be a site that broke: it is held against the one before it
    expect(getRuleHistory(db, cut)!.audits.at(-1)!.since!.auditId).toBe(first);
  });

  it('marks an interrupted audit, and holds the next one against the last complete one', () => {
    const first = save(on(AUDITED.slice(0, 3)), { day: 1, run: crawl, pages: read(AUDITED) });
    // A crawl always has its start page
    const [few, most] = [AUDITED.filter((_, i) => i === 0 || i >= 5), AUDITED.filter((_, i) => i !== 1)];
    const cut = save(on([], few), { day: 2, run: crawl, pages: read(few), status: 'interrupted' });
    const last = save(on([], most), { day: 3, run: { ...crawl, maxPages: 50 }, pages: read(most) });
    const { audits, rules } = getRuleHistory(db, last)!;
    expect(audits.map(({ partial }) => partial)).toEqual([false, true, false]);
    expect(audits[0]!.since).toBeNull();
    // Its fails went to 0 because their pages were not read, and that is said
    expect(rules[0]!.fail).toEqual([3, 0, 0]);
    expect(audits[1]!.since).toMatchObject({ auditId: first, missingPages: 4, newPages: 0 });
    expect(audits[2]!.since).toMatchObject({ auditId: first, missingPages: 1 });
    expect(audits[2]!.since!.runDifferences.map(({ option }) => option)).toContain('page limit');
    expect(getRuleHistory(db, last, { partial: false })).toMatchObject({ audits: [{ auditId: first }, { auditId: last }], leftOut: { partial: 1, otherKind: 0 } });
    expect(getSiteRuleHistory(db, 'shop.test')!.audits.at(-1)!.auditId).toBe(last);
    expect(getRuleHistory(db, cut)!.audits.at(-1)).toMatchObject({ auditId: cut, partial: true });
  });

  it('keeps single-page audits out of the history of crawls', () => {
    save(on([], [`${SHOP}/`]), { day: 1, run: { ...crawl, crawl: false } });
    const last = save(on([]), { day: 2, run: crawl });
    expect(getRuleHistory(db, last)).toMatchObject({ audits: [{ auditId: last }], leftOut: { otherKind: 1 } });
    expect(getRuleHistory(db, last, { allKinds: true })!.audits).toHaveLength(2);
  });

  it('refuses a check no audit has, and does not know a site without audits', () => {
    const last = save(on([]), { day: 1 });
    expect(() => getRuleHistory(db, last, { ruleIds: ['core-nothing'] })).toThrow('core-nothing');
    expect(getSiteRuleHistory(db, 'nowhere.test')).toBeNull();
  });

  it('is drawn with a gap where there is no reading', () => {
    expect(sparkline([null, 0, 0.1, 0.8])).toBe(' ·▁█');
    expect(sparkline([0, 0])).toBe('··');
  });
});

describe('duplicate groups', () => {
  const groups = (query = {}) => listDuplicateGroups(db, auditId, query)!;
  const urls = (group: DuplicateGroup) => group.members.map(({ url }) => url);
  beforeEach(() => {
    auditId = save(RULES, { pages: PAGES });
  });

  it('are pages with the same value, whatever its case and spacing, most linked first', () => {
    const [title] = groups({ kinds: ['title'] }).groups;
    expect(title).toMatchObject({ kind: 'title', value: 'Twin  shoes', size: 2, competing: 2, state: 'open', identical: true, canonicalTarget: null });
    expect(urls(title!)).toEqual([`${SHOP}/blog/news/b`, `${SHOP}/blog/news/a`]);
    expect(title!.members[0]).toEqual({ url: `${SHOP}/blog/news/b`, statusCode: 200, indexability: 'indexable', canonical: null, outside: null, inlinks: 7, redirectsHere: 0, similarity: null });
  });

  it('do not take a URL that redirects for a double of the page it leads to', () => {
    const { kinds, groups: found } = groups({ kinds: ['title', 'content'] });
    expect(found.flatMap(urls)).not.toContain(`${SHOP}/old`);
    expect(found.flatMap(urls)).not.toContain(`${SHOP}/blog/tips/c`);
    // The check does, and the difference is told
    expect(kinds.find(({ kind }) => kind === 'title')).toMatchObject({ groups: 1, pages: 2, openGroups: 1, reportedRedirects: 1, reportedAlone: 1 });
    // Asked about, it answers as that page
    expect(groups({ url: `${SHOP}/old`, kinds: ['near'] }).total).toBe(1);
  });

  it('count a page the crawl met only through redirects as that page, once', () => {
    const via = (position: number, path: string) => record(position, `${SHOP}${path}`, { title: 'Twin', firstStatus: 301, redirects: 1, finalUrl: `${SHOP}/new`, redirectTarget: `${SHOP}/new` });
    const pages = [record(0, `${SHOP}/`, { title: 'Twin' }), via(1, '/old-1'), via(2, '/old-2')];
    const all = pages.map(({ url }) => url);
    const title = (flagged: string[]) => {
      auditId = save({ core: { 'core-title-unique': everyPage(Object.fromEntries(flagged.map((url) => [url, 'fail' as const])), 'pass', all) } }, { pages });
      return groups({ kinds: ['title'] }).kinds.find(({ kind }) => kind === 'title');
    };
    // A check that compares pages reports one of the two; an earlier one reported both
    expect(title(all.slice(0, 2))).toMatchObject({ groups: 1, pages: 2, reportedRedirects: 0, reportedAlone: 0 });
    expect(title(all)).toMatchObject({ groups: 1, pages: 2, reportedRedirects: 1, reportedAlone: 0 });
  });

  it('are settled by a canonical, or by all but one being out of the index', () => {
    expect(groups({ kinds: ['h1'] }).groups).toMatchObject([
      { value: 'Shoe', state: 'canonicalised', competing: 1, canonicalTarget: `${HELP}/red`, members: [{ url: `${HELP}/red`, outside: null }, { url: `${HELP}/red-2`, outside: 'canonicalised' }] },
    ]);
    expect(groups({ kinds: ['description'] }).groups).toMatchObject([{ state: 'not-competing', competing: 1, members: [{ url: `${HELP}/y` }, { url: `${HELP}/x`, outside: 'noindex' }] }]);
    expect(groups({ state: 'open' }).groups.map(({ kind }) => kind)).toEqual(['near', 'content', 'title']);
    // Counted for each kind whatever is asked for, so that a filter can say how many are behind it
    const { kinds } = groups({ kinds: ['title'], state: 'open' });
    expect(Object.fromEntries(kinds.map(({ kind, states }) => [kind, Object.entries(states).filter(([, count]) => count > 0)]))).toEqual({
      content: [['open', 1]], near: [['open', 1]], title: [['open', 1]], description: [['not-competing', 1]], h1: [['canonicalised', 1]],
    });
    for (const { states, groups: all } of kinds) expect(Object.values(states).reduce((sum, count) => sum + count, 0)).toBe(all);
  });

  it('join similar pages, each with how close its closest is', () => {
    const [near] = groups({ kinds: ['near'] }).groups;
    expect(near).toMatchObject({ size: 3, identical: false, state: 'open' });
    expect(Object.fromEntries(near!.members.map((page) => [page.url.slice(SHOP.length), page.similarity]))).toEqual({ '/blog/news/a': 1, '/blog/news/b': 1, '/blog/tips/c': 0.86 });
  });

  it('are found by id, page and text, and sliced with their pages', () => {
    const all = groups();
    expect(all.total).toBe(5);
    const { id } = all.groups[0]!;
    const one = groups({ group: id, members: 1, memberOffset: 1 });
    expect(one.groups).toMatchObject([{ id, size: all.groups[0]!.size }]);
    expect(urls(one.groups[0]!)).toEqual([urls(all.groups[0]!)[1]]);
    expect(groups({ search: 'SHOE' }).groups.map(({ kind }) => kind).sort()).toEqual(['h1', 'title']);
    expect(groups({ limit: 2, offset: 4 }).groups).toHaveLength(1);
    expect(() => groups({ group: 'title-none' })).toThrow('no duplicate group');
  });

  it('say why there are none for a single page, or a check that did not run', () => {
    auditId = save({ core: { 'core-h1-present': [{ pageUrl: `${SHOP}/`, status: 'pass' }] } }, { pages: PAGES.slice(0, 1) });
    expect(groups()).toMatchObject({ stored: false, total: 0, groups: [], notice: null });
    expect(groups().kinds.every(({ unavailable }) => unavailable?.includes('needs a crawl') || unavailable?.includes('need a crawl'))).toBe(true);
    auditId = save({ core: { 'core-h1-present': everyPage({}) } }, { pages: PAGES });
    const near = groups().kinds.find(({ kind }) => kind === 'near')!;
    expect(near).toMatchObject({ groups: 0, unavailable: 'Not stored for this audit: it did not run content-duplicate-near.' });
    expect(groups().stored).toBe(true);
  });
});

describe('an audits.db from 8.1.0', () => {
  let old: AuditsDatabase;
  beforeEach(() => {
    const file = path.join(path.dirname(db.path), 'old.db');
    fs.writeFileSync(file, zlib.gunzipSync(fs.readFileSync(new URL('../storage/audits-db/fixtures/audits-8.1.0.db.gz', import.meta.url))));
    old = AuditsDatabase.open(file);
  });
  afterEach(() => old.close());

  it('has folders and a history from the results it kept, and says what it cannot tell', () => {
    const [{ audit_id: id, pages_audited: pages }] = old.getDb().prepare('SELECT audit_id, pages_audited FROM audits ORDER BY pages_audited DESC, started_at DESC, id DESC').all() as [{ audit_id: string; pages_audited: number }];
    const folders = listAuditFolders(old, id)!;
    expect(folders.notice).toContain('kept only the results');
    expect(folders.folders).toMatchObject([{ level: 0, pages, checkedPages: pages }]);
    expect(folders.folders[0]!.affectedPages).toBeGreaterThan(0);
    // Its rows say which check is advisory
    const issue = "FROM audit_results WHERE audit_id = (SELECT id FROM audits WHERE audit_id = ?) AND status IN ('fail', 'warn') AND weight IS NOT 0 AND advisory = 1";
    const { fails, warnings, scoredFails, scoredWarnings, advisoryFails, advisoryWarnings } = folders.folders[0]!;
    old.getDb().prepare("UPDATE audit_results SET advisory = 1 WHERE rule_id = (SELECT rule_id FROM audit_results WHERE status = 'fail' AND weight IS NOT 0 LIMIT 1)").run();
    const after = listAuditFolders(old, id)!.folders[0]!;
    expect([scoredFails + advisoryFails, scoredWarnings + advisoryWarnings]).toEqual([fails, warnings]);
    expect(after.advisoryFails).toBeGreaterThan(advisoryFails);
    expect(after.advisoryFails + after.advisoryWarnings).toBe(old.getDb().prepare(`SELECT COUNT(*) ${issue}`).pluck().get(id));
    expect([after.fails, after.scoredFails]).toEqual([fails, fails - after.advisoryFails]);

    const history = getRuleHistory(old, id, { ruleIds: ['core-favicon-present'] })!;
    const last = history.audits.length - 1;
    expect(history.rules[0]!.checked[last]).toBe(pages);
    expect(folders.folders[0]!.topRules.length).toBeGreaterThan(0);

    const duplicates = listDuplicateGroups(old, id)!;
    // No page facts: never "open" or "canonicalised" as if they were known
    expect(duplicates.groups.every(({ state, competing, members }) => state === 'unknown' && competing === null && members.every(({ inlinks }) => inlinks === null))).toBe(true);
    for (const kind of duplicates.kinds) if (kind.unavailable) expect(kind.unavailable).toContain('Not stored for this audit');
  });
});

describe('the commands and the API', () => {
  let server: Server;
  let base: string;
  beforeEach(async () => {
    auditId = save(RULES, { pages: PAGES });
    ({ server } = createServer({ routes: createSiteViewRoutes({ db: () => db }), token: 'token' }));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => new Promise((done) => server.close(done)));
  const get = (address: string) => fetch(`${base}${address}`, { headers: { 'X-SEOmator-Token': 'token', connection: 'close' } });

  async function said(run: () => Promise<unknown>) {
    const out: string[] = [];
    const err: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((text = '') => void out.push(`${text}\n`));
    vi.spyOn(console, 'error').mockImplementation((text) => void err.push(`${text}\n`));
    const write = vi.spyOn(process.stdout, 'write').mockImplementation((text) => (out.push(String(text)), true));
    await run();
    write.mockRestore();
    return { out: out.join(''), err: err.join('') };
  }
  const folders = (options = {}, target = auditId) => said(() => runFolders(target, { format: 'json', delimiter: 'comma', ...options }));
  const duplicates = (options = {}) => said(() => runDuplicates(auditId, { format: 'json', delimiter: 'comma', ...options }));
  const compare = (options = {}) => said(() => runCompare('shop.test', { json: true, trend: true, ...options } as never));

  it('give the same answer for the same question', async () => {
    const same = async (address: string, printed: { out: string }) => expect(JSON.parse(printed.out), address).toEqual(await (await get(address)).json());
    await same(`/api/audits/${auditId}/folders`, await folders());
    await same(`/api/audits/${auditId}/folders`, await folders({}, 'https://shop.test/any'));
    await same(`/api/audits/${auditId}/folders?folder=/blog&rule=core-title-unique&depth=2&sort=-share&affected=1`.replace('folder=/blog', 'folder=shop.test/blog'), await folders({ folder: 'shop.test/blog', rule: 'core-title-unique', depth: 2, sort: '-share', affected: true }));
    await same(`/api/audits/${auditId}/duplicates`, await duplicates());
    await same(`/api/audits/${auditId}/duplicates?kind=title,near&state=open&members=1&limit=1&offset=1`, await duplicates({ kind: 'title,near', state: 'open', members: 1, limit: 1, offset: 1 }));
    await same('/api/domains/shop.test/history?rule=core-title-unique', await compare({ rule: 'core-title-unique' }));
    await same(`/api/audits/${auditId}/history?affected=1`, await compare({ issues: true }));
  });

  it('refuse what cannot be answered', async () => {
    for (const [address, status] of [
      ['folders?folder=nope.test', 400], ['folders?depth=0', 400], ['folders?affected=maybe', 400], ['folders?sort=size', 400],
      ['history?rule=core-nothing', 400], ['history?limit=51', 400], ['duplicates?kind=body', 400], ['duplicates?state=closed', 400], ['duplicates?group=x', 400],
    ] as const) {
      expect((await get(`/api/audits/${auditId}/${address}`)).status, address).toBe(status);
    }
    for (const what of ['folders', 'history', 'duplicates']) expect((await get(`/api/audits/2020-01-01-aaaaaa/${what}`)).status, what).toBe(404);
    expect((await get('/api/domains/nowhere.test/history')).status).toBe(404);

    for (const run of [() => folders({ folder: 'nope.test' }), () => folders({}, 'nowhere.test'), () => folders({}, ''), () => duplicates({ kind: 'body' }), () => duplicates({ state: 'closed' }), () => compare({ rule: 'core-nothing' })]) {
      process.exitCode = undefined;
      const { out, err } = await run();
      expect(JSON.parse(`${out}${err}`)).toMatchObject({ code: expect.any(String), message: expect.any(String) });
      expect(process.exitCode).toBe(2);
    }
  });

  it('write a CSV a parser reads back', async () => {
    const rows = (text: string) => parse(text, { bom: true, columns: true, record_delimiter: '\r\n' }) as Array<Record<string, string>>;
    const byFolder = rows((await folders({ format: 'csv', depth: 20 })).out);
    expect(byFolder.map((row) => `${row['Host']}${row['Folder']}`)).toEqual(['shop.test/', 'shop.test/blog', 'shop.test/blog/news', 'shop.test/blog/tips', 'help.shop.test/']);
    const file = path.join(path.dirname(db.path), 'groups.csv');
    await duplicates({ format: 'csv', output: file });
    const pages = rows(fs.readFileSync(file, 'utf8'));
    expect(pages).toHaveLength(2 + 3 + 2 + 2 + 2);
    expect(pages.find((row) => row['URL'] === `${HELP}/red-2`)).toMatchObject({ Canonical: `${HELP}/red`, 'Shared text': 'Shoe' });
  });

  it('give the whole view as a file, whatever part of it is on the screen', async () => {
    const file = async (address: string) => {
      const answer = await get(`/api/audits/${auditId}/${address}`);
      return { name: answer.headers.get('content-disposition'), text: Buffer.from(await answer.arrayBuffer()).toString('utf8') };
    };
    const tree = await file('folders.csv?rule=core-title-unique&affected=1&limit=1');
    expect(tree.name).toContain(`shop.test-folders-${auditId}.csv`);
    expect(tree.text).toBe((await folders({ format: 'csv', depth: 20, rule: 'core-title-unique', affected: true })).out);
    const pages = await file('duplicates.csv?kind=h1,title&members=1&limit=1&delimiter=tab');
    expect(pages.name).toContain(`shop.test-duplicates-${auditId}.tsv`);
    const rows = parse(pages.text, { bom: true, columns: true, delimiter: '\t', record_delimiter: '\r\n' }) as Array<Record<string, string>>;
    expect(rows.map((row) => row['URL']).sort()).toEqual([`${HELP}/red`, `${HELP}/red-2`, `${SHOP}/blog/news/a`, `${SHOP}/blog/news/b`]);
    for (const [address, status] of [['folders.csv?folder=nope.test', 400], ['duplicates.csv?delimiter=pipe', 400]] as const) expect((await get(`/api/audits/${auditId}/${address}`)).status, address).toBe(status);
    expect((await get('/api/audits/2020-01-01-aaaaaa/folders.csv')).status).toBe(404);
  });

  it('give the history as a file: a record for each check and audit, and no number where there was no reading', async () => {
    const file = async (address: string) => {
      const answer = await get(`/api/audits/${auditId}/history.csv${address}`);
      const text = Buffer.from(await answer.arrayBuffer()).toString('utf8');
      return { name: answer.headers.get('content-disposition'), status: answer.status, rows: answer.ok ? (parse(text, { bom: true, columns: true, record_delimiter: '\r\n' }) as Array<Record<string, string>>) : [] };
    };
    const history = getRuleHistory(db, auditId)!;
    const { name, rows } = await file('');
    expect(name).toContain(`shop.test-history-${auditId}.csv`);
    expect(rows).toHaveLength(history.rules.length * history.audits.length);
    const number = (value: number | null | undefined) => (value === null || value === undefined ? '' : String(value));
    for (const rule of history.rules) {
      const mine = rows.filter((row) => row['Rule ID'] === rule.ruleId);
      expect(mine.map((row) => row['Audit'])).toEqual(history.audits.map((audit) => audit.auditId).reverse());
      mine.reverse().forEach((row, i) => {
        expect([row['Fail'], row['Warn'], row['Pages checked']], `${rule.ruleId} ${i}`).toEqual([number(rule.fail[i]), number(rule.warn[i]), number(rule.checked[i])]);
      });
    }
    expect(rows.find((row) => row['Rule ID'] === 'cwv-lcp')).toMatchObject({ Fail: '', Warn: '', 'Pages with an issue': '', Share: '', Difference: '' });
    // Narrowed as the screen is
    const ids = async (address: string) => [...new Set((await file(address)).rows.map((row) => row['Rule ID']))].sort();
    expect(await ids('?affected=1')).toEqual(['content-duplicate-near', 'core-h1-present', 'core-title-unique']);
    expect(await ids('?category=core&search=TITLE')).toEqual(['core-title-unique']);
    expect(await ids('?rule=core-h1-present')).toEqual(['core-h1-present']);
    expect((await file('?rule=core-nothing')).status).toBe(400);
    expect((await get('/api/audits/2020-01-01-aaaaaa/history.csv')).status).toBe(404);
  });

  it('says in the file what each audit is held against, and nothing of an interrupted one', () => {
    const audit = (id: string, since: string | null, partial = false) =>
      ({ auditId: id, startedAt: '2026-01-01T00:00:00.000Z', status: partial ? 'interrupted' : 'completed', partial, crawl: true, pages: 9, score: 1, engineVersion: '9', scoringVersion: 5, since: since && { auditId: since, comparable: since !== 'b', scoringModelChanged: false } }) as unknown as HistoryAudit;
    const text = ruleHistoryCsv({
      domain: 'x', leftOut: { partial: 0, otherKind: 0 }, audits: [audit('a', null), audit('b', 'a'), audit('cut', 'b', true), audit('d', 'b')],
      rules: [{ ruleId: 'core-x', ruleName: '=X', categoryId: 'core', advisory: true, fail: [4, 1, 0, 2], warn: [0, 1, 0, 2], checked: [8, 8, 1, 8], share: [0.5, 0.25, 0, 0.5] }],
    });
    const rows = parse(text, { bom: true, columns: true, record_delimiter: '\r\n' }) as Array<Record<string, string>>;
    expect(rows.map((row) => [row['Audit'], row['Pages with an issue'], row['Held against'], row['Difference'], row['Comparable']])).toEqual([
      ['d', '4', 'b', '2', 'no'], ['cut', '0', '', '', ''], ['b', '2', 'a', '-2', 'yes'], ['a', '4', '', '', ''],
    ]);
    expect(rows[0]).toMatchObject({ Check: "'=X", Advisory: 'yes', Share: '0.5' });
  });

  it('print tables a terminal can show', async () => {
    const tree = (await folders({ format: 'table', rule: 'core-title-unique,cwv-lcp' })).out;
    expect(tree).toContain('help.shop.test');
    expect(tree).toContain('/blog');
    expect(tree).toContain('No page was measured by cwv-lcp');
    const list = (await duplicates({ format: 'table', members: 1 })).out;
    expect(list).toContain('Same title');
    expect(list).toContain('…and 1 more');
    expect(list).toContain('100% similar');
    expect((await compare({ json: false, issues: true })).out).toContain('core-title-unique');
    const one = (await compare({ json: false, rule: 'core-title-unique,cwv-lcp' })).out;
    expect(one).toMatch(/4 fail\s+0 warn\s+of 11/);
    expect(one).toContain('could measure no page');
    expect(one).toContain('not the same as fixed');
  });

  it('leave the score history as it was', async () => {
    const trend = JSON.parse((await compare()).out);
    expect(JSON.stringify(trend)).toContain('score');
    expect(trend).not.toHaveProperty('rules');
  });
});
