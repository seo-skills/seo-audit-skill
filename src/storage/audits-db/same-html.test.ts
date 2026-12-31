/**
 * What a comparison says of a page that is read differently though its HTML is
 * the same: the measurement changed. Only then, and never where the HTML is not
 * known, or where a rule reads more than the HTML.
 */
import { afterEach, describe, expect, it } from 'vitest';
import '../../rules/loader.js';
import type { PageRecord } from '../../site/page-record.js';
import { HtmlRecorder } from '../html-recorder.js';
import { saveAuditToDatabase } from '../save-audit.js';
import { crawlDiff } from './crawl-diff.js';
import { measurementChanged } from './crawl-diff-model.js';
import type { AuditsDatabase } from './index.js';
import { SameHtml, ruleReads } from './same-html.js';
import { makeAuditResult, tempDatabase, type PageOutcome } from './test-fixtures.js';

const SITE = 'https://lamps.test/';
const POLICY = { save: true, rendered: true, crawlsPerSite: 9, maxBytes: 1e9 };
const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

/** Decided by the HTML; by the HTML and the rendered DOM; by a header; by the whole site */
const [HTML, DOM, HEADER, WHOLE] = ['content-keyword-stuffing', 'content-word-count', 'security-hsts', 'links-broken-internal'];
const RULES = [HTML, DOM, HEADER, WHOLE];

interface Version {
  /** null: not stored */
  html: string | null;
  rendered?: string;
  words?: number;
  status?: PageOutcome['status'];
  facts?: Partial<PageRecord>;
}

const record = (position: number, path: string, { words = 100, facts, rendered }: Version): PageRecord => ({
  position, url: `${SITE}${path}`, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null,
  contentType: 'text/html', depth: 1, indexability: 'indexable', indexabilityReason: null, nofollow: false, title: 't', description: 'd', h1: 'h', canonical: null,
  lang: 'en', pageKind: 'article', wordCount: words, responseMs: 10, sizeBytes: 1000, images: 1, inlinks: 2, outlinks: 3, externalLinks: 0, inSitemap: true,
  contentHash: 'c', mainHash: `m${words}`, render: rendered === undefined ? 'off' : 'done', lcpMs: null, cls: null, inpMs: null, fcpMs: null, ttfbMs: null, tbtMs: null,
  domNodes: 900, metrics: {}, ...facts,
});

function save(db: AuditsDatabase, pages: Record<string, Version>) {
  const list = Object.entries(pages);
  const outcomes = list.map(([path, { status = 'pass' }]): PageOutcome => ({ pageUrl: `${SITE}${path}`, status }));
  const saved = saveAuditToDatabase(makeAuditResult(SITE, { content: Object.fromEntries(RULES.map((rule) => [rule, outcomes])) }), { db, pages: list.map(([path, version], i) => record(i, path, version)) });
  const recorder = HtmlRecorder.begin(db.html, POLICY, { auditId: saved.auditId, url: SITE, crawl: true })!;
  for (const [path, { html, rendered }] of list) if (html !== null) recorder.add(`${SITE}${path}`, () => ({ source: html, ...(rendered !== undefined && { rendered }) }));
  recorder.finish();
  return saved;
}

function compare(before: Record<string, Version>, after: Record<string, Version>) {
  const { db, cleanup } = tempDatabase();
  cleanups.push(cleanup);
  const [was, now] = [save(db, before), save(db, after)];
  const diff = db.crawlDiff(now.id, was.id);
  return { db, was, now, diff, rule: (id: string) => diff.issues().find((rule) => rule.ruleId === id) };
}

const text = (token: string, body = 'Lamps made by hand') => `<html><body><form><input type="hidden" name="csrf_token" value="${token}"></form><p>${body}</p></body></html>`;
const [A, B] = [text('a81fe09bc2d34e5f6071'), text('0c9d8e7f6a5b4c3d2e1f')];

describe('a page whose HTML is the same in two audits', () => {
  it('has its issue and its words marked as measured differently, and its rule counts it', () => {
    const { diff, rule } = compare({ a: { html: A, words: 200, status: 'warn' }, b: { html: A } }, { a: { html: B, words: 120 }, b: { html: A, status: 'warn' } });
    expect(rule(HTML)).toMatchObject({ resolved: 1, appeared: 1, sameHtml: { resolved: 1, appeared: 1, severity: 0, unknown: 0 } });
    expect(rule(DOM)!.sameHtml).toEqual(rule(HTML)!.sameHtml);
    // A header or a link's answer can change with the HTML the same
    for (const id of [HEADER, WHOLE]) {
      expect(rule(id), id).toMatchObject({ resolved: 1, appeared: 1 });
      expect(rule(id), id).not.toHaveProperty('sameHtml');
    }
    const [a] = diff.pages({ search: '/a' }).pages;
    expect(a).toMatchObject({ sameHtml: true, facts: [{ fact: 'words', before: 200, after: 120, sameHtml: true }] });
    expect(a!.issues.filter(({ sameHtml }) => sameHtml).map(({ ruleId }) => ruleId).sort()).toEqual([HTML, DOM].sort());
    expect(diff.sameHtml()).toEqual({ pages: 2, values: [expect.objectContaining({ name: 'content', pages: 1 }), expect.objectContaining({ name: 'words', pages: 1 })], unknown: 0 });
    expect(diff.page(`${SITE}a`)).toMatchObject({ html: 'same', facts: expect.arrayContaining([expect.objectContaining({ fact: 'words', sameHtml: true })]) });
  });

  it('is said in one sentence, with the numbers of the lists', () => {
    const { diff } = compare({ a: { html: A, words: 200, status: 'warn' } }, { a: { html: B, words: 120 } });
    const said = measurementChanged({ sameHtml: diff.sameHtml(), issues: diff.issues() })!;
    expect(said).toContain('On 1 page the HTML is the same');
    expect(said).toContain('the page did not change; the measurement did');
    expect(said).toContain(`${HTML} resolved on 1 page`);
    expect(said).not.toContain(HEADER);
  });

  it('counts as many as the pages it marks', () => {
    const version = (i: number, later: boolean): Version => ({ html: i % 3 === 0 && later ? text('x', `Edited ${i}`) : later ? B : A, words: later ? 100 + i : 100, status: (i % 2 === 0) === later ? 'warn' : 'pass' });
    const site = (later: boolean) => Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`p${i}`, version(i, later)]));
    const { diff, rule } = compare(site(false), site(true));
    const { pages } = diff.pages({ limit: -1 });
    expect(diff.sameHtml().pages).toBe(8);
    expect(pages.filter((page) => page.sameHtml)).toHaveLength(8);
    expect(diff.pages({ sameHtml: true, limit: -1 }).pages.map(({ url }) => url)).toEqual(pages.filter((page) => page.sameHtml).map(({ url }) => url));
    for (const { name, pages: counted } of diff.sameHtml().values.filter((value) => value.name !== 'content')) {
      expect(pages.filter((page) => page.facts.some((fact) => fact.fact === name && fact.sameHtml)), name).toHaveLength(counted);
    }
    for (const change of ['appeared', 'resolved'] as const) {
      expect(pages.filter((page) => page.issues.some((issue) => issue.ruleId === HTML && issue.change === change && issue.sameHtml)), change).toHaveLength(rule(HTML)!.sameHtml![change]);
    }
  });

  it('is not claimed where the page was edited', () => {
    const { diff, rule } = compare({ a: { html: A, words: 200, status: 'warn' } }, { a: { html: text('x', 'Lamps'), words: 1 } });
    expect(rule(HTML)!.sameHtml).toEqual({ resolved: 0, appeared: 0, severity: 0, unknown: 0 });
    expect(diff.sameHtml()).toEqual({ pages: 0, values: [], unknown: 0 });
    expect(measurementChanged({ sameHtml: diff.sameHtml(), issues: diff.issues() })).toBeNull();
    expect(diff.pages().pages[0]).not.toHaveProperty('sameHtml');
    expect(diff.page(`${SITE}a`)!.html).toBe('changed');
  });

  it('is not claimed where the page answered differently', () => {
    const facts = { indexability: 'not-indexable', indexabilityReason: 'x-robots-tag' } as unknown as Partial<PageRecord>;
    const { diff } = compare({ a: { html: A, status: 'warn' } }, { a: { html: A, facts } });
    expect(diff.sameHtml()).toEqual({ pages: 0, values: [], unknown: 0 });
    expect(diff.page(`${SITE}a`)).not.toHaveProperty('html');
  });
});

describe('a check that reads every byte', () => {
  const LEAKED = 'security-leaked-secrets';
  it('is not said to have measured differently where a token differs, unlike a check that reads the tags', () => {
    expect(ruleReads(LEAKED)).toBe('bytes');
    const pair = { pid: 1, url: `${SITE}a`, previousUrl: `${SITE}a`, alike: true, rendered: false, previousRendered: false };
    const { db, was, now } = compare({ a: { html: A }, b: { html: A } }, { a: { html: B }, b: { html: A } });
    const html = new SameHtml(db.html, { now: now.auditId, was: was.auditId });
    expect([html.of(pair, 'served'), html.of(pair, 'bytes')]).toEqual([true, false]);
    expect(html.of({ ...pair, url: `${SITE}b`, previousUrl: `${SITE}b` }, 'bytes')).toBe(true);
    expect(html.of({ ...pair, url: `${SITE}c`, previousUrl: `${SITE}c` }, 'bytes')).toBeNull();
  });
});

describe('a page whose HTML is not known', () => {
  it.each([
    ['not stored in the earlier audit', null, A],
    ['not stored in the later one', A, null],
    ['stored in neither', null, null],
  ])('%s: it is unknown, not the same', (_, before, after) => {
    const { diff, rule } = compare({ a: { html: before, words: 200, status: 'warn' } }, { a: { html: after, words: 120 } });
    expect(rule(HTML)!.sameHtml).toEqual({ resolved: 0, appeared: 0, severity: 0, unknown: 1 });
    expect(diff.sameHtml()).toEqual({ pages: 0, values: [], unknown: 1 });
    expect(diff.page(`${SITE}a`)).not.toHaveProperty('html');
  });

  it('is so in a store that has neither audit', () => {
    const { was, now } = compare({ a: { html: A, status: 'warn' } }, { a: { html: A } });
    const { db: other, cleanup } = tempDatabase();
    cleanups.push(cleanup);
    expect(new SameHtml(other.html, { now: now.auditId, was: was.auditId }).of({ pid: 1, url: `${SITE}a`, previousUrl: `${SITE}a`, alike: true, rendered: false, previousRendered: false }, 'served')).toBeNull();
  });

  it('stays so past the limit of what one comparison reads, but for a page asked for by name', () => {
    const { db, was, now } = compare({ a: { html: A }, b: { html: A } }, { a: { html: B }, b: { html: A } });
    const small = new SameHtml(db.html, { now: now.auditId, was: was.auditId }, 10);
    const of = (path: string, whatever?: boolean) =>
      small.of({ pid: 1, url: `${SITE}${path}`, previousUrl: `${SITE}${path}`, alike: true, rendered: false, previousRendered: false }, 'served', whatever);
    expect(of('a')).toBeNull();
    // The same text has one id: nothing is read
    expect(of('b')).toBe(true);
    expect(of('a', true)).toBe(true);
  });
});

describe('a rule that reads the rendered DOM too', () => {
  const change = (before: Partial<Version>, after: Partial<Version>) => compare({ a: { html: A, status: 'warn', ...before } }, { a: { html: B, ...after } }).rule(DOM)!.sameHtml;

  it('is claimed only when that is the same as well', () => {
    expect(change({ rendered: A }, { rendered: B })).toMatchObject({ resolved: 1, unknown: 0 });
    expect(change({ rendered: A }, { rendered: text('x', 'Another text') })).toMatchObject({ resolved: 0, unknown: 0 });
  });

  it('is not known when one audit rendered the page and the other did not', () => {
    expect(change({ rendered: A }, {})).toMatchObject({ resolved: 0, unknown: 1 });
  });
});

it('reads the pairs of both audits only', () => {
  const { db, was, now } = compare({ a: { html: A }, gone: { html: A } }, { a: { html: A }, fresh: { html: A } });
  const diff = crawlDiff(db.getDb(), now.id, was.id);
  expect(diff.counts()).toMatchObject({ before: 3, after: 3, both: 2 });
  expect(diff.sameHtml()).toEqual({ pages: 0, values: [], unknown: 0 });
});
