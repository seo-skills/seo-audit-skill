/** What a comparison calls a change, and above all what it does not. */
import { afterEach, describe, expect, it } from 'vitest';
import '../../rules/loader.js';
import { saveAuditToDatabase } from '../save-audit.js';
import type { PageRecord } from '../../site/page-record.js';
import { noPageAs } from '../../pages/no-page-messages.js';
import { metricChanged } from './crawl-diff-model.js';
import { diffLines, getSiteChanges } from './site-diff.js';
import { writeSiteFiles, type SiteFiles } from './site-files.js';
import { makeAuditResult, tempDatabase, type PageOutcome } from './test-fixtures.js';

const SITE = 'https://diff.test/';
const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

function open() {
  const t = tempDatabase();
  cleanups.push(t.cleanup);
  return t.db;
}
type Db = ReturnType<typeof open>;

function record(position: number, path: string, facts: Partial<PageRecord> = {}): PageRecord {
  return {
    position, url: `${SITE}${path}`, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null,
    contentType: 'text/html; charset=utf-8', depth: 1, indexability: 'indexable', indexabilityReason: null, nofollow: false,
    title: `Title ${path}`, description: 'd', h1: 'h', canonical: `${SITE}${path}`, lang: 'en', pageKind: 'article', wordCount: 100,
    responseMs: 10, sizeBytes: 1000, images: 1, inlinks: 2, outlinks: 3, externalLinks: 0, inSitemap: true, contentHash: 'c', mainHash: `m${path}`,
    render: 'off', lcpMs: null, cls: null, inpMs: null, fcpMs: null, ttfbMs: null, tbtMs: null, domNodes: 900, metrics: {}, ...facts,
  };
}
const outcome = (path: string, status: PageOutcome['status']): PageOutcome => ({ pageUrl: `${SITE}${path}`, status, ...(status === 'not-measured' && { weight: 0 }) });
/** An audit that ran one check, which passed everywhere, unless told otherwise */
const save = (db: Db, pages: PageRecord[], rules: Record<string, PageOutcome[]> = { 'core-charset-present': pages.map(({ url }) => ({ pageUrl: url, status: 'pass' })) }) => saveAuditToDatabase(makeAuditResult(SITE, { core: rules }), { db, pages });

/** Two audits of one page, and what the comparison says of it */
function pair(before: Partial<PageRecord>, after: Partial<PageRecord>) {
  const db = open();
  const was = save(db, [record(0, '', before)]);
  const now = save(db, [record(0, '', after)]);
  const diff = db.crawlDiff(now.id, was.id);
  return { list: diff.pages({ unchanged: true }).pages[0]!, view: diff.page(SITE)! };
}

describe('a page in two crawls', () => {
  it('is not changed when nothing changed, and is left out of the list', () => {
    const db = open();
    const was = save(db, [record(0, '')]);
    const now = save(db, [record(0, '')]);
    const diff = db.crawlDiff(now.id, was.id);
    expect(diff.pages()).toEqual({ total: 0, pages: [] });
    expect(diff.pages({ unchanged: true }).total).toBe(1);
    expect(diff.counts()).toMatchObject({ before: 1, after: 1, both: 1, changed: 0 });
  });

  it('tells a tag taken away from a number nobody took', () => {
    const { list, view } = pair({ description: 'd', render: 'done', lcpMs: 1000 }, { description: null });
    // The page was read and has none: that is a change
    expect(list.facts).toEqual([expect.objectContaining({ fact: 'description', before: 'd', after: null })]);
    // LCP was not measured: that is not
    expect(list.kinds).toEqual(['description']);
    expect(list.metrics).toEqual([]);
    expect(view.metrics.find((metric) => metric.metric === 'lcp_ms')).toMatchObject({
      before: 1000, after: null, state: 'not-measured', why: 'not measured in the later crawl (it did not render pages)',
    });
  });

  it('does not blame the render for a number that does not need one', () => {
    const { view } = pair({ metrics: { similar_pages: 1 } }, {});
    expect(view.metrics.find((metric) => metric.metric === 'similar_pages')!.why).toBe('not measured in the later crawl');
  });

  it('shows how response time moved and never calls it a change', () => {
    const { list, view } = pair({ responseMs: 10 }, { responseMs: 4000 });
    expect(list.kinds).toEqual([]);
    expect(view.metrics.find((metric) => metric.metric === 'response_ms')).toMatchObject({ state: 'moved', before: 10, after: 4000, why: 'differs on every run' });
  });

  it('counts a vital that moved past what two loads differ by', () => {
    expect(pair({ render: 'done', lcpMs: 1200 }, { render: 'done', lcpMs: 3000 }).list.kinds).toEqual(['vitals']);
    expect(pair({ render: 'done', lcpMs: 1200 }, { render: 'done', lcpMs: 1500 }).list.kinds).toEqual([]);
  });

  it('does not set the title of a page against the title of an error', () => {
    const { list, view } = pair({}, { statusCode: 500, firstStatus: 500, title: 'Error' });
    expect(list.kinds).toEqual(['gone', 'status']);
    expect(view.facts.find((fact) => fact.fact === 'title')).toMatchObject({ state: 'not-compared' });
  });
});

it('metricChanged needs the floor and the share', () => {
  expect(metricChanged('lcp_ms', 1000, 1499)).toBe(false);
  expect(metricChanged('lcp_ms', 5000, 5600)).toBe(false);
  expect(metricChanged('lcp_ms', 1000, 1500)).toBe(true);
  expect(metricChanged('images', 3, 4)).toBe(true);
  expect(metricChanged('images', 3, 3)).toBe(false);
  expect(metricChanged('response_ms', 1, 9999)).toBe(false);
});

describe('issues in two crawls', () => {
  it('counts pages, so a fault that spreads from 5 to 500 is seen though its worst page is the same', () => {
    const db = open();
    const paths = Array.from({ length: 600 }, (_, i) => `p${i}`);
    const run = (failing: number) =>
      save(db, paths.map((path, i) => record(i, path)), { 'core-title-present': paths.map((path, i) => outcome(path, i < failing ? 'fail' : 'pass')) });
    const was = run(5);
    const now = run(500);
    const [rule] = db.crawlDiff(now.id, was.id).issues();
    expect(rule).toMatchObject({ before: 5, after: 500, change: 495, appeared: 495, stayed: 5, resolved: 0 });
    expect(db.crawlDiff(was.id, now.id).issues()[0]).toMatchObject({ resolved: 495, appeared: 0 });
  });

  it('resolves nothing on a page that shows an error with status 200 now, nor makes it lighter', () => {
    const db = open();
    const paths = ['a', 'b'];
    const pages = paths.map((path, i) => record(i, path));
    const both = (a: PageOutcome, b: PageOutcome['status']) => [a, outcome('b', b)];
    const was = save(db, pages, {
      'core-title-length': both(outcome('a', 'pass'), 'pass'),
      'images-alt-present': both(outcome('a', 'fail'), 'fail'),
      'perf-dom-size': both(outcome('a', 'fail'), 'fail'),
      'technical-404-page': both(outcome('a', 'fail'), 'fail'),
    });
    const after = (message: string) =>
      save(db, pages, {
        // No check of the title's presence ran: any check of content says it
        'core-title-length': both({ ...outcome('a', 'not-measured'), reason: 'not-applicable', message }, 'pass'),
        'images-alt-present': both(outcome('a', 'pass'), 'pass'),
        'perf-dom-size': both(outcome('a', 'warn'), 'warn'),
        'technical-404-page': both(outcome('a', 'pass'), 'pass'),
      });
    const read = (now: { id: number }) => {
      const diff = db.crawlDiff(now.id, was.id);
      return { diff, rules: Object.fromEntries(diff.issues().map((rule) => [rule.ruleId, rule])) };
    };
    const { diff, rules } = read(after(noPageAs('errorScreen', 'Server "error"').message));
    expect(rules['images-alt-present']).toMatchObject({ resolved: 1, notMeasuredNow: 1, noPageNow: 1 });
    expect(rules['perf-dom-size']).toMatchObject({ stayed: 2, lighter: 1, noPageNow: 0 });
    // The site's own answer does not hang on what this address shows
    expect(rules['technical-404-page']).toMatchObject({ resolved: 2, noPageNow: 0 });
    expect(diff.noPageNow()).toMatchObject({ pages: 1, why: expect.stringContaining('shows an error') });
    expect(diff.pages({ kinds: ['issues-resolved'] }).pages.map(({ url }) => url)).toEqual([`${SITE}b`]);
    // Another reason of the same kind says nothing of the page
    const other = read(after('The title is not judged here'));
    expect(other.rules['images-alt-present']).toMatchObject({ resolved: 2, notMeasuredNow: 0, noPageNow: 0 });
    expect(other.diff.noPageNow()).toBeNull();
  });

  it('compares an error screen with an error screen, and a new one with nothing', () => {
    const db = open();
    const shown = { ...outcome('a', 'not-measured'), reason: 'not-applicable', message: noPageAs('errorScreen', 'Server error').message } as const;
    const screen = (alt: PageOutcome['status']) => save(db, [record(0, 'a')], { 'core-title-length': [shown], 'images-alt-present': [outcome('a', alt)] });
    const [broken, fixed] = [screen('fail'), screen('pass')];
    // It showed the error before too, so the image on it was fixed
    const diff = db.crawlDiff(fixed.id, broken.id);
    expect(diff.issues().find(({ ruleId }) => ruleId === 'images-alt-present')).toMatchObject({ resolved: 1, notMeasuredNow: 0, noPageNow: 0 });
    expect(diff.noPageNow()).toBeNull();
    // An address only the later audit has was no page that went away
    const other = save(db, [record(0, 'b')], { 'core-title-length': [outcome('b', 'pass')] });
    expect(db.crawlDiff(fixed.id, other.id).noPageNow()).toBeNull();
  });

  it('calls a check that took no reading neither fixed nor new', () => {
    const db = open();
    const pages = ['a', 'b'].map((path, i) => record(i, path));
    const was = save(db, pages, { 'core-title-present': [outcome('a', 'fail'), outcome('b', 'pass')], 'core-h1-present': [outcome('a', 'warn')] });
    // One is not measured, the other did not run at all
    const now = save(db, pages, { 'core-title-present': [outcome('a', 'not-measured'), outcome('b', 'pass')] });
    const issues = Object.fromEntries(db.crawlDiff(now.id, was.id).issues().map((rule) => [rule.ruleId, rule]));
    expect(issues['core-title-present']).toMatchObject({ notMeasuredNow: 1, resolved: 0 });
    expect(issues['core-h1-present']).toMatchObject({ notMeasuredNow: 1, resolved: 0 });
    const back = Object.fromEntries(db.crawlDiff(was.id, now.id).issues().map((rule) => [rule.ruleId, rule]));
    expect(back['core-title-present']).toMatchObject({ newlyMeasured: 1, appeared: 0 });
    expect(db.crawlDiff(now.id, was.id).counts().kinds['issues-resolved']).toBe(0);
  });

  it('tells a warning that became a failure from one that is simply still there', () => {
    const db = open();
    const was = save(db, [record(0, 'a')], { 'core-title-present': [outcome('a', 'warn')] });
    const now = save(db, [record(0, 'a')], { 'core-title-present': [outcome('a', 'fail')] });
    const diff = db.crawlDiff(now.id, was.id);
    expect(diff.issues()[0]).toMatchObject({ stayed: 1, worse: 1, appeared: 0 });
    expect(diff.pages().pages[0]).toMatchObject({ kinds: ['issues-severity'], issues: [{ change: 'worse', before: 'warn', after: 'fail' }] });
  });

  it('is read again after one of the audits changed', () => {
    const db = open();
    const was = save(db, [record(0, 'a')]);
    const now = save(db, [record(0, 'a', { title: 'New' })]);
    expect(db.crawlDiff(now.id, was.id).counts().kinds.title).toBe(1);
    db.deleteAudit(now.auditId);
    const again = save(db, [record(0, 'a')]);
    expect(db.crawlDiff(again.id, was.id).counts().changed).toBe(0);
  });
});

describe('a URL that redirects', () => {
  const TO = `${SITE}new`;
  const moved = { finalUrl: TO, redirectTarget: TO, redirects: 1, firstStatus: 301 };
  /** As audits stored it before `redirect` rows: the page it leads to, with that page's findings */
  const old = (): PageRecord => record(0, 'old', { ...moved, title: 'Title new', canonical: TO, mainHash: 'mnew' });
  const row = (): PageRecord =>
    record(0, 'old', {
      ...moved, state: 'redirect', indexability: 'redirect', indexabilityReason: `redirects to ${TO}`, title: null, description: null, h1: null, canonical: null, lang: null,
      pageKind: null, wordCount: null, contentType: null, responseMs: null, sizeBytes: null, images: null, outlinks: null, externalLinks: null, contentHash: null, mainHash: null, domNodes: null,
    });
  const pages = (first: PageRecord) => [first, record(1, 'new')];
  /** The title rule warns on every page it ran on; the redirect rule passes, or warns on the URL that redirects */
  const audit = (db: Db, first: PageRecord, redirect: PageOutcome['status'] = 'pass') =>
    save(db, pages(first), {
      'core-title-length': [...(first.state === 'redirect' ? [] : [outcome('old', 'warn')]), outcome('new', 'warn')],
      'redirect-type': [outcome('old', redirect), outcome('new', 'pass')],
    });
  const compare = (db: Db, now: { id: number }, was: { id: number }) => {
    const diff = db.crawlDiff(now.id, was.id);
    return { changed: diff.pages().pages.map(({ url, kinds }) => [url, kinds]), page: diff.page(`${SITE}old`)!, rule: (id: string) => diff.issues().find(({ ruleId }) => ruleId === id) };
  };

  it('in an audit that read the page behind it and in one that did not has not changed', () => {
    const db = open();
    const [was, now] = [audit(db, old()), audit(db, row())];
    for (const [later, earlier] of [[now, was], [was, now]] as const) {
      const { changed, page } = compare(db, later, earlier);
      expect(changed).toEqual([]);
      expect(page.facts.filter(({ state }) => state === 'changed')).toEqual([]);
    }
    // Its copy of the page's issue is not fixed, and the page is not gone
    const { page, rule } = compare(db, now, was);
    expect(page.issues.map(({ ruleId, change }) => [ruleId, change])).toEqual([['core-title-length', 'was-error']]);
    expect(rule('core-title-length')).toMatchObject({ before: 2, after: 1, stayed: 1, resolved: 0, onGonePages: 0, onErrorPages: 1 });
    // Nor is it a new issue the other way round
    expect(compare(db, was, now).page.issues.map(({ change }) => change)).toEqual(['measured-now']);
  });

  it('since the last audit is that, with where it leads', () => {
    const db = open();
    const { changed, page, rule } = compare(db, audit(db, row()), audit(db, record(0, 'old')));
    expect(changed).toEqual([[`${SITE}old`, ['gone', 'status', 'redirect']]]);
    expect(page.facts.filter(({ state }) => state === 'changed').map(({ fact, before, after }) => [fact, before, after])).toEqual([['status', 200, 301], ['redirect', null, TO]]);
    expect(rule('core-title-length')).toMatchObject({ resolved: 0, onGonePages: 1 });
  });

  it('has the findings of the redirect rules compared like any other', () => {
    const db = open();
    const fixed = compare(db, audit(db, row(), 'pass'), audit(db, row(), 'warn'));
    expect(fixed.page.issues.map(({ ruleId, change }) => [ruleId, change])).toEqual([['redirect-type', 'resolved']]);
    const appeared = compare(db, audit(db, row(), 'warn'), audit(db, row(), 'pass'));
    expect(appeared.page.issues.map(({ ruleId, change }) => [ruleId, change])).toEqual([['redirect-type', 'appeared']]);
  });

  it('has no finding about the site: that is on the pages, one fewer than an older audit has it on', () => {
    const db = open();
    const RULE = 'crawl-sitemap-non-200';
    const site = (first: PageRecord, status: PageOutcome['status'], on = ['old', 'new']) => save(db, pages(first), { [RULE]: on.map((path) => outcome(path, status)) });
    const finding = (now: { id: number }, was: { id: number }) => db.crawlDiff(now.id, was.id).siteFindings().map(({ change, before, after }) => [change, before?.pages, after?.pages]);
    const [was, now] = [site(old(), 'warn'), site(row(), 'warn', ['new'])];
    expect(finding(now, was)).toEqual([['stayed', 2, 1]]);
    const { changed, page } = compare(db, now, was);
    expect(changed).toEqual([]);
    expect(page.issues).toMatchObject([{ ruleId: RULE, change: 'was-error', site: true }]);
    expect(finding(site(row(), 'pass', ['new']), now)).toEqual([['resolved', 1, 0]]);
    // The check took no reading on the pages it ran on. The redirect beside them is no page it passed on
    expect(finding(site(row(), 'not-measured', ['', 'new']), now)).toEqual([['not-measured-now', 1, 0]]);
  });
});

describe('robots.txt and sitemaps in two crawls', () => {
  const files = (robots: Partial<SiteFiles['robots']> = {}, sitemap: Partial<SiteFiles['sitemap']> = {}): SiteFiles => ({
    robots: { url: `${SITE}robots.txt`, origin: SITE, outcome: 'ok', status: 200, content: 'User-agent: *\n', ...robots },
    sitemap: { urls: [], entries: [], sources: [], documents: [], isIndex: false, skippedSitemaps: 0, complete: true, gaps: [], ...sitemap },
  });
  function compare(before: SiteFiles | null, after: SiteFiles | null, limit?: number) {
    const db = open();
    const [was, now] = [save(db, [record(0, '')]), save(db, [record(0, '')])];
    if (before) writeSiteFiles(db.getDb(), was.id, before);
    if (after) writeSiteFiles(db.getDb(), now.id, after);
    return getSiteChanges(db.getDb(), now.id, was.id, limit);
  }

  it('does not call a file that could not be read removed', () => {
    expect(compare(files(), files({ outcome: 'error', status: 503, content: undefined })).robots).toMatchObject({ state: 'not-compared', lines: [] });
    expect(compare(files(), files({ outcome: 'absent', status: 404, content: undefined })).robots).toMatchObject({ state: 'removed' });
    expect(compare(null, files()).robots.state).toBe('not-compared');
    expect(compare(files(), files()).robots.state).toBe('same');
  });

  it('gives whole totals with a short list, and doubts what was not read in full', () => {
    const urls = Array.from({ length: 30 }, (_, i) => `${SITE}${i}`);
    const { sitemap } = compare(files({}, { urls }), files({}, { urls: urls.slice(0, 5), complete: false }), 3);
    expect(sitemap).toMatchObject({ before: 30, after: 5, added: { total: 0 }, removed: { total: 25 } });
    expect(sitemap.removed.urls).toHaveLength(3);
    expect(sitemap.removed.uncertain).toContain('later crawl');
  });

  it('diffs lines', () => {
    const short = (before: string, after: string) => diffLines(before, after).map((line) => `${{ same: ' ', added: '+', removed: '-', skipped: '~' }[line.kind]}${line.text}`);
    expect(short('a\nb\nc', 'a\nx\nc\nd')).toEqual([' a', '-b', '+x', ' c', '+d']);
    expect(short('a', 'a')).toEqual([' a']);
  });
});

describe('broken external links in two crawls', () => {
  const RULE = 'links-external-valid';
  const GONE = 'https://elsewhere.test/gone';
  const link = (url: string) => ({ url, internal: false, type: 'link' as const, anchor: 'x', nofollow: false, sponsored: false, ugc: false, navigation: false });
  type Check = 'broken' | 'ok' | 'unverified';
  /** An audit of one page with these links to other sites */
  const audit = (db: Db, targets: Record<string, Check>, counted = Object.values(targets).filter((check) => check === 'broken').length) =>
    saveAuditToDatabase(
      makeAuditResult(SITE, { links: { [RULE]: [{ pageUrl: SITE, status: 'warn', message: `${Object.keys(targets).length} links`, details: { brokenCount: counted } }] } }),
      {
        db,
        pages: [record(0, '')],
        links: {
          pages: new Map([[0, Object.keys(targets).map(link)]]),
          targets: Object.entries(targets).map(([url, check]) => ({ url, internal: false, page: null, check, status: check === 'broken' ? 404 : 200, redirectsTo: null, reason: null })),
        },
      }
    );
  const addresses = (before: Parameters<typeof audit>[1], after: Parameters<typeof audit>[1], counted?: number) => {
    const db = open();
    const [was, now] = [audit(db, before), audit(db, after, counted)];
    return db.crawlDiff(now.id, was.id).page(SITE)!.issues[0]!.addresses;
  };

  it('are told apart by address', () => {
    expect(addresses({ [GONE]: 'broken' }, { [GONE]: 'broken', 'https://elsewhere.test/fine': 'ok' })).toEqual({ added: [], gone: [] });
    expect(addresses({ [GONE]: 'broken', 'https://elsewhere.test/b': 'ok' }, { 'https://elsewhere.test/b': 'broken' })).toEqual({ added: ['https://elsewhere.test/b'], gone: [GONE] });
  });

  it('are no fix when the server refused the later check, and no answer when the links and the check disagree', () => {
    expect(addresses({ [GONE]: 'broken', 'https://elsewhere.test/b': 'broken' }, { [GONE]: 'unverified', 'https://elsewhere.test/b': 'broken' })).toMatchObject({ added: [], gone: [], unknown: expect.any(String) });
    expect(addresses({ [GONE]: 'broken' }, { 'https://elsewhere.test/b': 'broken' }, 3)).toEqual({ added: [], gone: [], unknown: 'the stored links do not match what the check counted' });
  });
});

it('names every part of what became of an issue, and the parts add up to the totals', () => {
  const db = open();
  const paths = ['fixed', 'stays', 'unmeasured', 'left'];
  const status = (now: boolean) => (path: string) => outcome(path, path === 'stays' ? 'fail' : path === 'came' ? (now ? 'fail' : 'pass') : path === 'new' ? 'fail' : !now ? 'fail' : path === 'unmeasured' ? 'not-measured' : 'pass');
  const [then, later] = [[...paths, 'came'], ['fixed', 'stays', 'unmeasured', 'came', 'new']];
  const was = save(db, then.map((path, i) => record(i, path)), { 'core-title-present': then.map(status(false)) });
  const now = save(db, later.map((path, i) => record(i, path)), { 'core-title-present': later.map(status(true)) });
  const [rule] = db.crawlDiff(now.id, was.id).issues();
  expect(rule!.summary).toBe('1 resolved, 1 appeared, 1 not measured now, 1 on new pages, 1 on pages not crawled this time, 1 still there. Pages with the issue: 4 before, 3 after. Not known on 2 pages whether the HTML is the same.');
  const { before, after, resolved, appeared, stayed, notMeasuredNow, newlyMeasured, onNewPages, onBrokenPages, onGonePages, onErrorPages, onUnseenPages } = rule!;
  expect(resolved + stayed + notMeasuredNow + onGonePages + onErrorPages + onUnseenPages).toBe(before);
  expect(appeared + stayed + newlyMeasured + onNewPages + onBrokenPages).toBe(after);
});
