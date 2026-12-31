/**
 * The reports of an audit: that every number has the list it opens, that the
 * parts of a chart add up, that what an audit does not hold is not 0, which
 * audit it is held against, and that every surface gives the same answer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parse } from 'csv-parse/sync';
import '../rules/loader.js';
import { AI_BOTS_BY_PURPOSE } from '../rules/geo/ai-bot-access.js';
import { getAllRules } from '../rules/registry.js';
import { AuditsDatabase } from '../storage/audits-db/index.js';
import { LINK_FLAGS } from '../storage/audits-db/link-store.js';
import { listAllLinks } from './links.js';
import type { AllLinksQuery, LinkCheck } from '../storage/audits-db/links-model.js';
import { writeSiteFiles, type SiteFiles } from '../storage/audits-db/site-files.js';
import type { ReportBar, ReportChart, ReportFigure, ReportSectionId, ReportTarget, SiteReportQuery, SiteReports } from '../storage/audits-db/site-reports-model.js';
import type { DuplicateQuery } from '../storage/audits-db/site-views-model.js';
import { problemOf } from '../storage/audits-db/site-reports/rules.js';
import { makeAuditResult, tempDatabase, type PageOutcome, type RuleSpec } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import type { AuditLinks, PageLink } from '../site/page-links.js';
import type { PageRecord } from '../site/page-record.js';
import { listAuditPages } from './pages.js';
import { listAuditFiles } from './files.js';
import { filesOf as usedFiles } from '../storage/audits-db/test-fixtures.js';
import type { FileQuery } from '../storage/audits-db/files-model.js';
import { createServer } from './server.js';
import { createSiteReportRoutes } from './site-reports-api.js';
import { getSiteReports, siteReportsCsv } from './site-reports.js';
import { listDuplicateGroups } from './site-views.js';

const shared = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock('../storage/index.js', async (original) => ({
  ...(await original<typeof import('../storage/index.js')>()),
  getAuditsDatabase: () => shared.db,
  closeAuditsDatabase: () => {},
}));
const { runReports } = await import('../commands/reports.js');

const SHOP = 'https://shop.test';

function record(position: number, url: string, facts: Partial<PageRecord> = {}): PageRecord {
  return {
    position, url, finalUrl: url, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null,
    contentType: 'text/html; charset=utf-8', depth: 1, indexability: 'indexable', indexabilityReason: null, nofollow: false,
    title: `Title ${url}`, description: `About ${url}`, h1: `H1 ${url}`, canonical: url, lang: 'en', pageKind: null, wordCount: 400,
    responseMs: 100, sizeBytes: 60_000, images: 0, inlinks: 3, outlinks: 1, externalLinks: 0, inSitemap: true, contentHash: `c${url}`, mainHash: null,
    noindex: false, hreflangCodes: '', modifiedOn: '', compression: 'gzip', render: 'off', lcpMs: null, cls: null, inpMs: null, fcpMs: null, ttfbMs: null, tbtMs: null, domNodes: null, metrics: { h1_count: 1, title_px: 300, title_length: 20, description_length: 90, description_px: 500, html_transfer_bytes: 9000 }, ...facts,
  };
}
const NOTHING: Partial<PageRecord> = { title: null, description: null, h1: null, canonical: null, lang: null, wordCount: null, responseMs: null, sizeBytes: null, contentHash: null, contentType: null, noindex: null, hreflangCodes: null, modifiedOn: null, compression: null, outlinks: null, externalLinks: null, metrics: {} };
const redirect = (status: number, to: string, end = 200, hops = 1): Partial<PageRecord> => ({ ...NOTHING, state: 'redirect', indexability: 'redirect', firstStatus: status, statusCode: end, redirects: hops, redirectTarget: `${SHOP}${to}`, finalUrl: `${SHOP}${to}` });

const PAGES: PageRecord[] = [
  record(0, `${SHOP}/`, { depth: 0, inlinks: 0, inSitemap: false, hreflangCodes: 'de, en, x-default', modifiedOn: '2026-01-10', compression: 'br' }),
  // Named with a slash and a campaign parameter: still its own address
  record(1, `${SHOP}/a`, { canonical: `${SHOP}/a/?utm_source=x`, wordCount: 99, responseMs: 800, hreflangCodes: 'en-gb', modifiedOn: '2025-10-13', compression: 'zstd', metrics: { h1_count: 2, title_px: 580, title_length: 60 } }),
  record(2, `${SHOP}/b`, { title: 'Twin', nofollow: true, modifiedOn: '2025-10-12', compression: 'none', wordCount: 100, responseMs: 801, contentHash: 'same', metrics: { h1_count: 1, title_px: 581 } }),
  record(3, `${SHOP}/c`, { title: 'twin', wordCount: 300, responseMs: 1801, contentHash: 'same', canonical: `${SHOP}/b`, indexability: 'canonicalised', lang: 'de', noindex: true, hreflangCodes: 'de, en', modifiedOn: '2025-01-10' }),
  record(4, `${SHOP}/d`, { title: '', description: null, h1: null, wordCount: 2500, canonical: null, lang: '', inSitemap: false, depth: 12, modifiedOn: '2025-01-09', metrics: {} }),
  record(5, `${SHOP}/noindex`, { indexability: 'noindex', noindex: true, modifiedOn: '2026-01-12', nofollow: true, canonical: `${SHOP}/b`, lang: 'en-GB' }),
  record(6, `${SHOP}/file.pdf`, { ...NOTHING, state: 'not-html', indexability: 'not-a-page', contentType: 'application/PDF', responseMs: 10 }),
  record(7, `${SHOP}/old`, redirect(301, '/a')),
  record(8, `${SHOP}/older`, { ...redirect(302, '/a', 200, 2), inlinks: 9 }),
  record(9, `${SHOP}/lost`, redirect(308, '/gone', 404)),
  record(10, `${SHOP}/away`, { ...redirect(307, '/x'), state: 'off-host', indexability: 'not-a-page', finalUrl: 'https://other.test/x' }),
  record(11, `${SHOP}/loop`, { ...redirect(302, '/loop', 302, 5), state: 'redirect-loop', indexability: 'not-a-page' }),
  record(12, `${SHOP}/gone`, { ...NOTHING, statusCode: 404, firstStatus: 404, indexability: 'error', contentType: 'text/html' }),
  record(13, `${SHOP}/dead`, { ...NOTHING, state: 'error', statusCode: 0, firstStatus: 0, error: 'timed out', indexability: 'error', depth: null }),
  record(14, `http://help.shop.test/x`, { depth: null, inlinks: 0, inSitemap: true, canonical: 'http://help.shop.test/x' }),
];
const AUDITED = PAGES.filter(({ state }) => state === 'audited').map(({ url }) => url);
const each = (issues: Record<string, PageOutcome['status']>): PageOutcome[] =>
  AUDITED.map((pageUrl) => ({ pageUrl, status: issues[pageUrl] ?? 'pass', ...(issues[pageUrl] === 'not-measured' && { weight: 0 }) }));
const RULES: RuleSpec = {
  htmlval: { 'htmlval-multiple-titles': each({ [`${SHOP}/a`]: 'fail' }), 'htmlval-multiple-descriptions': each({}) },
  social: {
    'social-og-title': each({ [`${SHOP}/d`]: 'fail', [`${SHOP}/b`]: 'warn' }),
    'social-og-image': each({ [`${SHOP}/d`]: 'not-measured', [`${SHOP}/b`]: 'fail' }),
    'social-og-image-size': each({ [`${SHOP}/a`]: 'warn' }),
  },
  i18n: { 'i18n-hreflang': each({ [`${SHOP}/c`]: 'warn' }), 'i18n-hreflang-return-links': each({ [`${SHOP}/c`]: 'fail', [`${SHOP}/a`]: 'fail' }) },
};

const link = (url: string, anchor: string, facts: Partial<PageLink> = {}): PageLink => ({ url, internal: url.startsWith(SHOP), type: 'link', anchor, nofollow: false, sponsored: false, ugc: false, navigation: false, ...facts });
const target = (url: string, page: number | null, check: LinkCheck, status: number | null) => ({ url, internal: url.startsWith(SHOP), page, check, status, redirectsTo: null, reason: null });
const LINKS: AuditLinks = {
  pages: new Map([
    [0, [
      link(`${SHOP}/`, 'Home', { navigation: true }), link(`${SHOP}/a`, 'A', { navigation: true }), link(`${SHOP}/a`, 'A', { navigation: true }), link(`${SHOP}/a`, '', { type: 'image' }),
      link(`${SHOP}/gone`, 'Gone', { nofollow: true }), link('https://other.test/x', 'Other', { nofollow: true, sponsored: true }), link('https://wall.test/', 'Wall & co', { ugc: true }),
    ]],
    [1, [link(`${SHOP}/`, 'Home', { navigation: true }), link(`${SHOP}/a`, 'A', { type: 'canonical' }), link('https://other.test/gone', 'Other')]],
    // Read on a URL that only redirects: the links are those of the page it leads to
    [7, [link(`${SHOP}/a`, '', { type: 'redirect' }), link(`${SHOP}/`, 'Home')]],
  ]),
  targets: [
    target(`${SHOP}/`, 0, 'ok', 200), target(`${SHOP}/a`, 1, 'ok', 200), target(`${SHOP}/gone`, 12, 'broken', 404),
    target('https://other.test/x', null, 'ok', 200), target('https://wall.test/', null, 'unverified', 999), target('https://other.test/gone', null, 'broken', 410),
  ],
};
const ROBOTS = 'User-agent: *\nDisallow: /a\n\nUser-agent: GPTBot\nUser-agent: PerplexityBot\nDisallow: /\n';
const filesOf = (robots: Partial<SiteFiles['robots']> = {}, complete = true): SiteFiles => ({
  robots: { url: `${SHOP}/robots.txt`, origin: SHOP, outcome: 'ok', status: 200, content: ROBOTS, ...robots },
  sitemap: { urls: [], entries: [], sources: [], isIndex: false, skippedSitemaps: 0, documents: [], complete, gaps: [] } as unknown as SiteFiles['sitemap'],
});

let db: AuditsDatabase;
let cleanup: () => void;

function save(options: { pages?: PageRecord[] | null; links?: AuditLinks; files?: SiteFiles; rules?: RuleSpec; day?: number; status?: string } = {}): string {
  const { pages = PAGES, links = LINKS, files = filesOf(), rules = RULES, day = 10, status } = options;
  const saved = saveAuditToDatabase(makeAuditResult(`${SHOP}/`, rules), { db, ...(pages && { pages, links, files: usedFiles(`${SHOP}/`) }) });
  const raw = db.getDb();
  raw.prepare('UPDATE audits SET started_at = ? WHERE id = ?').run(new Date(Date.UTC(2026, 0, day)).toISOString(), saved.id);
  if (status) raw.prepare('UPDATE audits SET status = ? WHERE id = ?').run(status, saved.id);
  writeSiteFiles(raw, saved.id, files);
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

const read = (id: string, query: SiteReportQuery = {}) => getSiteReports(db, id, query)!;
const section = (reports: SiteReports, id: ReportSectionId) => reports.sections.find((one) => one.id === id)!;
const figures = (reports: SiteReports, id: ReportSectionId) => Object.fromEntries(section(reports, id).figures.map((one) => [one.id, one.value]));
const chart = (reports: SiteReports, id: ReportSectionId, name: string): ReportChart => section(reports, id).charts.find((one) => one.id === name)!;
/** The bars that are not 0 */
const bars = (one: ReportChart) => Object.fromEntries(one.bars.filter(({ value }) => value > 0).map(({ id, value }) => [id, value]));

/** Rows the links view has for a query, by its rules read here a second time: `<a>` links on other pages, repeats aside */
function linkRows(id: string, query: Record<string, string>): number {
  const known = new Set(['scope', 'check', 'rel', 'placement', 'status', 'target', 'anchor', 'withoutAnchor']);
  for (const key of Object.keys(query)) expect(known, key).toContain(key);
  const rows = db.getDb().prepare(
    `SELECT t.url, t.internal, t.verdict, t.status, l.flags, l.anchor FROM audit_link_edges e JOIN audit_links l ON l.id = e.link_id JOIN audit_link_targets t ON t.id = l.target_id
     JOIN audit_pages p ON p.id = e.page_id JOIN audits a ON a.id = p.audit_id WHERE a.audit_id = ? AND l.type IN (0, 1) AND t.page_id IS NOT p.id AND p.state <> 'redirect'`
  ).all(id) as Array<{ url: string; internal: number; verdict: string; status: number | null; flags: number; anchor: string }>;
  const { scope, check, rel, placement, status, target: url, anchor, withoutAnchor } = query;
  return rows.filter((row) =>
    (!scope || (scope === 'internal') === (row.internal === 1)) && (!check || row.verdict === check) && (!status || String(row.status) === status) && (!url || row.url === url) &&
    (!anchor || row.anchor === anchor) && (!withoutAnchor || row.anchor === '') && (!placement || (placement === 'navigation') === ((row.flags & LINK_FLAGS.navigation) !== 0)) &&
    (!rel || (rel === 'followed' ? (row.flags & 7) === 0 : (row.flags & LINK_FLAGS[rel as 'nofollow']) !== 0))
  ).length;
}

/** The rows of the list a number opens */
function rowsOf(id: string, to: ReportTarget): number {
  if (to.view === 'pages') {
    const list = listAuditPages(db, id, { filters: to.filters, limit: -1 })!;
    expect(list.rows).toHaveLength(list.total);
    return list.total;
  }
  if (to.view === 'links') {
    const { withoutAnchor, ...query } = to.query;
    const list = listAllLinks(db, id, { ...query, ...(withoutAnchor && { withoutAnchor: true }), limit: -1 } as AllLinksQuery)!;
    expect(list.total).toBe(linkRows(id, to.query));
    return list.total;
  }
  if (to.view === 'files') return listAuditFiles(db, id, { ...(to.query as FileQuery), limit: -1 })!.rows.length;
  // The names the duplicates view reads from its address
  for (const key of Object.keys(to.query)) expect(['kind', 'state', 'q', 'url']).toContain(key);
  return listDuplicateGroups(db, id, { ...(to.query['kind'] && { kinds: [to.query['kind']] }), ...(to.query['state'] && { state: to.query['state'] }), limit: -1 } as DuplicateQuery)!.groups.length;
}

describe('a number', () => {
  it('is as many as the list it opens has rows', () => {
    const id = save();
    let opened = { pages: 0, links: 0, duplicates: 0, files: 0 };
    const check = (where: string, one: ReportFigure | ReportBar) => {
      // A size leads to its one file
      if (!one.target || where === 'files/largest') return;
      opened = { ...opened, [one.target.view]: opened[one.target.view] + 1 };
      expect(rowsOf(id, one.target), `${where} ${one.id} ${JSON.stringify(one.target)}`).toBe(one.value);
    };
    for (const { id: name, figures: all, charts } of read(id, { top: -1 }).sections) {
      for (const figure of all) check(name, figure);
      for (const one of charts) for (const bar of [...one.bars, ...(one.rows ?? []).flatMap((row) => row.bars)]) check(`${name}/${one.id}`, bar);
    }
    expect(opened.pages).toBeGreaterThan(150);
    expect(opened.links).toBeGreaterThan(30);
    expect(opened.duplicates).toBeGreaterThan(5);
    expect(opened.files).toBeGreaterThan(40);
  });

  it('is a part of its chart, and the parts add up', () => {
    const sum = (list: ReadonlyArray<{ value: number }>) => list.reduce((all, { value }) => all + value, 0);
    for (const { id, charts } of read(save()).sections) {
      for (const one of charts.filter(({ kind }) => kind === 'parts' || kind === 'buckets')) {
        expect(sum(one.bars), `${id}/${one.id}`).toBe(one.total);
        for (const row of one.rows ?? []) {
          expect(sum(row.bars), `${id}/${one.id}/${row.id}`).toBe(row.total);
          expect(row.bars.map((bar) => bar.id)).toEqual(one.bars.map((bar) => bar.id));
        }
        if (one.rows) expect(one.rows.reduce((all, { total }) => all + total, 0), `${id}/${one.id}`).toBe(one.total);
      }
    }
  });
});

describe('the sections', () => {
  let reports: SiteReports;
  beforeEach(() => {
    reports = read(save());
  });

  it('tell pages, files, redirects and errors apart', () => {
    expect(figures(reports, 'pages')).toEqual({ total: 15, html: 7, files: 1, redirects: 5, broken: 1, 'no-answer': 1 });
    expect(bars(chart(reports, 'pages', 'status-codes'))).toEqual({ 200: 8, 301: 1, 302: 2, 307: 1, 308: 1, 404: 1, none: 1 });
    expect(bars(chart(reports, 'pages', 'content-types'))).toEqual({ 'text/html': 8, 'application/pdf': 1, none: 6 });
    expect(bars(chart(reports, 'pages', 'protocols'))).toEqual({ https: 14, http: 1 });
    expect(bars(chart(reports, 'pages', 'found-in'))).toEqual({ 'links-and-sitemap': 12, links: 1, sitemap: 1, neither: 1 });
    expect(chart(reports, 'pages', 'status-by-depth').rows!.map(({ label, total }) => [label, total])).toEqual([['Start page', 1], ['1 click', 11], ['More than 10 clicks', 1], ['No path of links from the start page', 2]]);
    expect(chart(reports, 'pages', 'found-in').bars.find(({ id }) => id === 'neither')!.label).toBe('Neither: the start page, or named by a redirect, canonical or hreflang');
  });

  it('say what keeps pages out of the index, and which page a canonical names', () => {
    expect(figures(reports, 'indexability')).toMatchObject({ indexable: 5, 'not-indexable': 10, 'indexable-not-in-sitemap': 2, nofollow: 2, noindex: 2 });
    expect(bars(chart(reports, 'indexability', 'reasons'))).toEqual({ noindex: 1, canonicalised: 1, redirect: 3, error: 2, 'not-a-page': 3 });
    expect(bars(chart(reports, 'indexability', 'canonicals'))).toEqual({ self: 4, other: 2, none: 1 });
  });

  it('read noindex and nofollow together, also on a page that is out for another reason', () => {
    expect(bars(chart(reports, 'indexability', 'robots'))).toEqual({ 'index-follow': 4, 'index-nofollow': 1, 'noindex-follow': 1, 'noindex-nofollow': 1 });
    expect(chart(reports, 'indexability', 'robots').total).toBe(7);
  });

  it('count the pages that name each hreflang code, and each code once', () => {
    expect(figures(reports, 'languages')).toMatchObject({ 'with-hreflang': 3, 'no-hreflang': 4, 'hreflang-codes': 4 });
    const codes = chart(reports, 'languages', 'hreflang-codes');
    // `en` is not `en-gb`
    expect(codes.bars.map(({ id, value }) => [id, value])).toEqual([['de', 2], ['en', 2], ['en-gb', 1], ['x-default', 1]]);
    expect(codes.bars[1]!.target).toEqual({ view: 'pages', filters: ['state=audited', 'redirects=0', 'status=2xx', 'hreflang=en'] });
    expect(chart(read(reports.auditId, { top: 1 }), 'languages', 'hreflang-codes')).toMatchObject({ more: 3 });
  });

  it('tell how the HTML was compressed, and how long ago a page says it changed', () => {
    expect(bars(chart(reports, 'speed', 'compression'))).toEqual({ br: 1, gzip: 4, zstd: 1, none: 1 });
    expect(figures(reports, 'speed')['not-compressed']).toBe(1);
    // The audit is of 2026-01-10: 89 days and 90, 365 days and 366, and a date to come
    const ages = chart(reports, 'ai', 'modified');
    expect(bars(ages)).toEqual({ 'under-3-months': 2, '3-12-months': 2, 'over-12-months': 1, future: 1, none: 1 });
    expect(figures(reports, 'ai')['dated']).toBe(6);
    // Told, never judged
    expect(ages.bars.every(({ tone }) => tone === 'neutral')).toBe(true);
  });

  it('split the types of redirect by clicks', () => {
    const types = chart(reports, 'redirects', 'types-by-depth');
    expect(bars(types)).toEqual(bars(chart(reports, 'redirects', 'types')));
    expect(types.rows!.map(({ id, total }) => [id, total])).toEqual([['1', 5]]);
    expect(types.rows![0]!.bars.find(({ id }) => id === '302')).toMatchObject({ value: 2, target: { filters: ['redirects>0', 'depth=1', 'status=302'] } });
  });

  it('count each link on another page once, whatever redirects to that page', () => {
    expect(figures(reports, 'links')).toEqual({ internal: 5, external: 3, 'internal-broken': 1, 'external-broken': 1, 'internal-nofollow': 1, 'internal-no-text': 1 });
    expect(bars(chart(reports, 'links', 'rel'))).toEqual({ followed: 5, nofollow: 2, sponsored: 1, ugc: 1 });
    expect(bars(chart(reports, 'links', 'internal-anchors'))).toEqual({ A: 2, Gone: 1, Home: 1 });
    expect(bars(chart(reports, 'links', 'top-hosts'))).toEqual({ 'other.test': 2, 'wall.test': 1 });
    // A refusal of another site is no broken link, and no filter names its status
    expect(chart(reports, 'links', 'external-status').bars.find(({ id }) => id === '999')).toMatchObject({ tone: 'neutral', target: null });
    expect(chart(reports, 'links', 'external-status').bars.find(({ id }) => id === '410')!.tone).toBe('warn');
  });

  it('tell how URLs redirect and where they end', () => {
    expect(figures(reports, 'redirects')).toEqual({ total: 5, chains: 2, loops: 1, broken: 1, 'other-site': 1 });
    expect(bars(chart(reports, 'redirects', 'types'))).toEqual({ 301: 1, 302: 2, 307: 1, 308: 1 });
    expect(bars(chart(reports, 'redirects', 'chain-length'))).toEqual({ 1: 3, 2: 1, '5+': 1 });
    expect(chart(reports, 'redirects', 'most-linked').bars[0]).toMatchObject({ id: `${SHOP}/older`, value: 9 });
  });

  it('cut ranges where the checks do, and call nothing wrong that they do not', () => {
    const tones = (one: ReportChart) => one.bars.map(({ id, tone, value }) => [id, tone, value]);
    expect(tones(chart(reports, 'content', 'words'))).toEqual([['0-99', 'fail', 1], ['100-299', 'warn', 1], ['300-499', 'neutral', 2], ['500-999', 'neutral', 0], ['1000-2499', 'neutral', 0], ['2500+', 'neutral', 1]]);
    expect(tones(chart(reports, 'speed', 'response-time')).slice(-3)).toEqual([['500-800', 'neutral', 1], ['800-1800', 'warn', 1], ['1800+', 'fail', 1]]);
    expect(tones(chart(reports, 'content', 'title-width')).slice(-3)).toEqual([['400-580', 'neutral', 1], ['580-620', 'warn', 1], ['620+', 'fail', 0]]);
    expect(chart(reports, 'speed', 'html-size').bars.at(-1)).toMatchObject({ label: 'Over 2 MB', tone: 'fail' });
    expect(chart(reports, 'links', 'pages-in').bars.every(({ tone }) => tone === 'neutral')).toBe(true);
  });

  it('put a page that is exactly at a limit on the side its check does', () => {
    const at = (path: string, facts: Partial<PageRecord>, transfer: number) => record(0, `${SHOP}${path}`, { render: 'done', ...facts, metrics: { html_transfer_bytes: transfer } });
    const pages = [
      at('/under', { responseMs: 800, lcpMs: 2499, cls: 0.09, inpMs: 199 }, 102_400),
      at('/at', { responseMs: 801, lcpMs: 2500, cls: 0.1, inpMs: 200 }, 102_401),
      at('/over', { responseMs: 1800, lcpMs: 4000, cls: 0.3, inpMs: 501 }, 400_000),
    ].map((page, position) => ({ ...page, position }));
    const edges = read(save({ pages, links: { pages: new Map(), targets: [] }, rules: { core: { 'core-title-present': pages.map(({ url }) => ({ pageUrl: url, status: 'pass' as const })) } } }));
    expect(figures(edges, 'speed')).toEqual({ slow: 2, large: 2, 'slow-lcp': 2, shifting: 2, 'slow-inp': 2, 'not-compressed': 0 });
    expect(bars(chart(edges, 'speed', 'response-time'))).toEqual({ '500-800': 1, '800-1800': 2 });
    expect(bars(chart(edges, 'speed', 'lcp'))).toEqual({ '1000-2500': 1, '2500-4000': 2 });
    expect(bars(chart(edges, 'speed', 'cls'))).toEqual({ '0-0.1': 1, '0.1-0.25': 1, '0.25+': 1 });
    expect(bars(chart(edges, 'speed', 'inp'))).toEqual({ '0-200': 1, '200-500': 1, '500+': 1 });
  });

  it('count one, several and no title, description and H1', () => {
    expect(bars(chart(reports, 'content', 'titles'))).toEqual({ one: 3, several: 1, none: 1 });
    expect(bars(chart(reports, 'content', 'descriptions'))).toEqual({ one: 4, none: 1 });
    expect(bars(chart(reports, 'content', 'h1s'))).toEqual({ one: 3, several: 1, none: 1 });
  });

  it('say how many pages have a text of their own', () => {
    expect(bars(chart(reports, 'duplicates', 'content-pages'))).toEqual({ unique: 5, canonicalised: 2 });
    expect(bars(chart(reports, 'duplicates', 'title-pages'))).toEqual({ unique: 4, canonicalised: 2, empty: 1 });
    expect(figures(reports, 'duplicates')).toMatchObject({ 'title-open': 0, 'near-open': null });
    expect(section(reports, 'duplicates').notes.join()).toContain('Similar content');
  });

  it('give the checks on share tags and hreflang with the pages they read', () => {
    expect(chart(reports, 'social', 'present').bars).toMatchObject([{ label: 'og:title', value: 6, total: 8 }, { label: 'og:image', value: 6, total: 7 }]);
    expect(figures(reports, 'social')).toEqual({ incomplete: 2, issues: 3 });
    expect(figures(reports, 'languages')).toEqual({ 'with-language': 6, 'no-language': 1, 'hreflang-issues': 2, 'with-hreflang': 3, 'no-hreflang': 4, 'hreflang-codes': 4 });
    expect(bars(chart(reports, 'languages', 'languages'))).toEqual({ en: 4, de: 1, 'en-GB': 1 });
    expect(chart(reports, 'languages', 'hreflang').bars.map(({ id, tone, value }) => [id, tone, value])).toEqual([['i18n-hreflang-return-links', 'fail', 2], ['i18n-hreflang', 'warn', 1]]);
  });

  it('name the problem beside the number of pages that have it, not what the check wants', () => {
    const [social, hreflang] = [chart(reports, 'social', 'checks'), chart(reports, 'languages', 'hreflang')];
    expect([social.title, hreflang.title]).toEqual(['Pages with a problem, by check', 'Pages with an hreflang problem, by check']);
    expect(social.bars).toMatchObject([{ id: 'social-og-image-size', label: 'Declared share image size is not the real one', value: 1, total: 8 }]);
    expect(hreflang.bars.map(({ label, total }) => [label, total])).toEqual([['Hreflang does not list the page itself', 8], ['Hreflang tags missing, wrong or incomplete', 8]]);
    // One that is new here still cannot be read as "this many are fine"
    expect(problemOf('social-new-check', 'Card Looks Good')).toBe('Problem with: Card Looks Good');
    const unnamed = getAllRules().filter(({ id, name, informational }) => /^social-|hreflang/.test(id) && !informational && !/^social-(og-(title|description|image|url)|twitter-card)$/.test(id) && problemOf(id, name).startsWith('Problem with'));
    expect(unnamed.map(({ id }) => id)).toEqual([]);
  });

  it('read the stored robots.txt as each AI crawler would, for the host it is about', () => {
    const value = (kind: string, id: string) => chart(reports, 'ai', kind).bars.find((bar) => bar.id === id)!.value;
    const { citation, training } = AI_BOTS_BY_PURPOSE;
    expect(figures(reports, 'ai')).toEqual({ 'search-allowed': citation.length - 1, 'search-blocked': 1, 'training-allowed': training.length - 1, 'training-blocked': 1, dated: 6 });
    expect(chart(reports, 'ai', 'search-crawlers').total).toBe(6);
    expect([value('search-crawlers', 'OAI-SearchBot'), value('search-crawlers', 'PerplexityBot'), value('training-crawlers', 'GPTBot')]).toEqual([5, 0, 0]);
  });
});

describe('what an audit does not hold', () => {
  it('is null with a reason, and never 0', () => {
    const bare = PAGES.map((page) => ({ ...page, inSitemap: null, inlinks: null, metrics: {} }));
    const id = save({ pages: bare, rules: { core: { 'core-title-present': each({}) } }, files: filesOf({ outcome: 'error', status: 503, problem: 'HTTP 503' }) });
    db.getDb().prepare('UPDATE audits SET links_state = NULL WHERE audit_id = ?').run(id);
    const reports = read(id);
    expect(figures(reports, 'links').internal).toBeNull();
    expect(figures(reports, 'indexability')['sitemap-not-indexable']).toBeNull();
    expect(figures(reports, 'content')['several-h1']).toBeNull();
    expect(figures(reports, 'social')).toEqual({ incomplete: null, issues: null });
    expect(figures(reports, 'speed')['slow-lcp']).toBeNull();
    expect(figures(reports, 'ai')['search-allowed']).toBeNull();
    for (const name of ['links', 'indexability', 'content', 'social', 'languages', 'speed', 'ai', 'pages'] as const) expect(section(reports, name).notes, name).not.toEqual([]);
    for (const { figures: all } of reports.sections) for (const one of all) if (one.value === null) expect(one.target, one.id).toBeNull();
  });

  it('is what the pages say of themselves, in an audit from before it was stored', () => {
    const id = save({ pages: PAGES.map(({ noindex: _, hreflangCodes: _codes, modifiedOn: _day, compression: _how, ...page }) => page) });
    const reports = read(id);
    const of = { indexability: [['noindex'], 'robots'], languages: [['with-hreflang', 'no-hreflang', 'hreflang-codes'], 'hreflang-codes'], speed: [['not-compressed'], 'compression'], ai: [['dated'], 'modified'] } as const;
    for (const [name, [unknown, missing]] of Object.entries(of) as Array<[keyof typeof of, (typeof of)[keyof typeof of]]>) {
      for (const figure of unknown) expect(figures(reports, name)[figure], figure).toBeNull();
      expect(chart(reports, name, missing)).toBeUndefined();
      expect(section(reports, name).notes.filter((note) => note.includes('is not stored for this audit')), name).toHaveLength(1);
    }
    // Held against it, a number of now is new to know and not a rise from 0
    const now = read(save({ day: 11 }));
    expect(now.previous!.auditId).toBe(id);
    expect(section(now, 'languages').figures.find((one) => one.id === 'with-hreflang')).toMatchObject({ value: 3, previous: null });
    expect(chart(now, 'speed', 'compression').bars.every(({ previous }) => previous === null)).toBe(true);
  });

  it('is every number of a crawl stopped before its first page, with a reason in each section', () => {
    const id = save({ pages: null, rules: {}, status: 'interrupted' });
    db.getDb().prepare("UPDATE audits SET links_state = 'partial', pages_audited = 0 WHERE audit_id = ?").run(id);
    const reports = read(id);
    for (const { id: name, figures: all, notes } of reports.sections.filter((one) => one.id !== 'ai')) {
      expect(all.map(({ value }) => value).filter((value) => value !== null), name).toEqual([]);
      expect(notes, name).not.toEqual([]);
    }
    expect(section(reports, 'links')).toMatchObject({ charts: [], notes: ['This audit stored no page, so its links are not known.'] });
  });

  it('tell a robots.txt that was refused from one that is not there', () => {
    const notes = (status: number) => section(read(save({ files: filesOf({ outcome: 'absent', status, content: undefined }) })), 'ai').notes.join(' ');
    expect(notes(403)).toContain('robots.txt answered HTTP 403, which crawlers take for a site without rules, so every crawler is let in.');
    expect(notes(403)).not.toContain('has no robots.txt');
    expect(notes(404)).toContain('The site has no robots.txt, so every crawler is let in.');
  });

  it('says when a sitemap was not read in full, and when there is no robots.txt', () => {
    const reports = read(save({ files: filesOf({ outcome: 'absent', status: 404, content: undefined }, false) }));
    expect(section(reports, 'indexability').notes.join()).toContain('Not every sitemap');
    expect(figures(reports, 'ai')).toMatchObject({ 'search-blocked': 0, 'training-blocked': 0 });
  });

  it('is most of an audit stored by 8.1.0', () => {
    const file = path.join(path.dirname(db.path), 'old.db');
    fs.writeFileSync(file, zlib.gunzipSync(fs.readFileSync(new URL('../storage/audits-db/fixtures/audits-8.1.0.db.gz', import.meta.url))));
    const old = AuditsDatabase.open(file);
    try {
      for (const id of old.getDb().prepare('SELECT audit_id FROM audits').pluck().all() as string[]) {
        const reports = getSiteReports(old, id)!;
        expect(reports.sections).toHaveLength(11);
        const pages = section(reports, 'pages');
        expect(pages.figures.every(({ value }) => value === null)).toBe(true);
        expect(pages.charts).toEqual([]);
        for (const name of ['pages', 'speed', 'social'] as const) expect(section(reports, name).notes, name).toEqual(['This audit has no list of its pages, so their numbers are not known.']);
        expect(section(reports, 'files')).toMatchObject({ charts: [], notes: [expect.stringContaining('were not stored')] });
      }
    } finally {
      old.close();
    }
  });
});

describe('the audit before', () => {
  it('is the last completed one of the same kind, and its numbers stand beside', () => {
    const single = { ...RULES, social: {}, i18n: {}, htmlval: { 'htmlval-multiple-titles': [{ pageUrl: `${SHOP}/`, status: 'pass' as const }] } };
    const first = save({ day: 1, pages: PAGES.filter(({ url }) => !url.endsWith('/gone')).map((page) => (page.url.endsWith('/a') ? { ...page, firstStatus: 203, statusCode: 203 } : page)) });
    save({ day: 2, status: 'interrupted' });
    save({ day: 3, rules: single, pages: [PAGES[0]!] });
    const reports = read(save({ day: 4 }));
    expect(reports.previous!.auditId).toBe(first);
    expect(section(reports, 'pages').figures.find(({ id }) => id === 'broken')).toMatchObject({ value: 1, previous: 0 });
    const codes = chart(reports, 'pages', 'status-codes').bars;
    expect(codes.find(({ id }) => id === '404')).toMatchObject({ value: 1, previous: 0 });
    // A part only the other audit had
    expect(codes.find(({ id }) => id === '203')).toMatchObject({ value: 0, previous: 1 });
  });

  it('is found in a ranking however far down it was, and is not known for a redirect that was none', () => {
    save({ day: 1, pages: PAGES.map((page) => (page.url.endsWith('/older') ? { ...page, inlinks: 1 } : page.url.endsWith('/old') ? { ...page, redirects: 0 } : page)) });
    const reports = read(save({ day: 2 }), { top: 1 });
    expect(chart(reports, 'redirects', 'most-linked')).toMatchObject({ more: 4, bars: [{ id: `${SHOP}/older`, value: 9, previous: 1 }] });
    const all = chart(read(reports.auditId, { top: -1 }), 'redirects', 'most-linked');
    expect(all.bars.find(({ id }) => id === `${SHOP}/old`)!.previous).toBeNull();
    expect(JSON.stringify(reports)).not.toContain('absentUnknown');
  });

  it('did not have 0 of what it did not measure, and neither has this one', () => {
    const unmeasured = AUDITED.map((pageUrl) => ({ pageUrl, status: 'not-measured' as const, weight: 0 }));
    const less: RuleSpec = { ...RULES, htmlval: { ...RULES['htmlval'], 'htmlval-multiple-titles': unmeasured }, social: { ...RULES['social'], 'social-og-image-size': unmeasured } };
    const without = PAGES.map((page) => ({ ...page, metrics: Object.fromEntries(Object.entries(page.metrics).filter(([name]) => name !== 'h1_count')) }));
    save({ day: 1 });
    const lesser = read(save({ day: 2, rules: less, pages: without }));
    const full = read(save({ day: 3 }));
    const previous = (one: ReportChart) => Object.fromEntries(one.bars.map((bar) => [bar.id, bar.previous]));

    // Measured now, not before: not known, where 0 would read as new
    expect(chart(full, 'social', 'checks').bars).toMatchObject([{ id: 'social-og-image-size', value: 1, previous: null }]);
    for (const name of ['titles', 'h1s']) expect(previous(chart(full, 'content', name)), name).toEqual({ one: null, several: null, none: 1 });
    // Measured before, not now: no bar of 0 pages with the other audit's total
    expect(section(lesser, 'social').charts.map(({ id }) => id)).toEqual(['present', 'missing']);
    for (const name of ['titles', 'h1s']) expect(previous(chart(lesser, 'content', name)), name).toEqual({ uncounted: null, none: 1 });
    // Pages with any of the issues, when other checks were there to find one
    const issues = (reports: SiteReports) => section(reports, 'social').figures.map(({ id, previous: earlier }) => [id, earlier]);
    expect([issues(full), issues(lesser)]).toEqual([[['incomplete', 2], ['issues', null]], [['incomplete', 2], ['issues', null]]]);
    // Neither counts them: the same question, so the same answer
    const again = read(save({ day: 4, rules: less, pages: without }), { against: lesser.auditId });
    expect(previous(chart(again, 'content', 'h1s'))).toEqual({ uncounted: 4, none: 1 });
    expect(JSON.stringify([full, lesser])).not.toMatch(/"(lump|checks)":[{[]/);
  });

  it('leaves out a check that only the other audit measured, beside those both did', () => {
    const share = (more: RuleSpec[string]): RuleSpec => ({ ...RULES, social: { ...RULES['social'], ...more } });
    save({ day: 1, rules: share({ 'social-share-buttons': each({ [`${SHOP}/a`]: 'warn' }) }) });
    expect(chart(read(save({ day: 2 })), 'social', 'checks').bars).toMatchObject([{ id: 'social-og-image-size', value: 1, previous: 1 }]);
  });

  it('is said to be of another site when it is', () => {
    const other = save({ day: 1 });
    db.getDb().prepare("UPDATE audits SET domain = 'other.test' WHERE audit_id = ?").run(other);
    const id = save({ day: 2 });
    const { previous, notice } = read(id, { against: other });
    expect(previous).toMatchObject({ auditId: other, domain: 'other.test' });
    expect(notice).toContain('is of another site, other.test');
    save({ day: 1 });
    expect(read(id)).toMatchObject({ previous: { domain: 'shop.test' }, notice: null, notCompared: null });
  });

  it('is another when named, none when asked for none, and none for a crawl that did not finish', () => {
    const [first, second, last] = [save({ day: 1 }), save({ day: 2 }), save({ day: 3 })];
    expect(read(last).previous!.auditId).toBe(second);
    expect(read(last, { against: first }).previous!.auditId).toBe(first);
    const alone = read(last, { against: null });
    expect(alone).toMatchObject({ previous: null, notCompared: 'Not compared with another audit.' });
    expect(read(first).notCompared).toBe('There is no earlier crawl of this site to compare with.');
    expect(alone.sections.every((one) => one.figures.every(({ previous }) => previous === null))).toBe(true);
    expect(() => read(last, { against: '2020-01-01-aaaaaa' })).toThrow('no stored audit');
    const cut = read(save({ day: 4, status: 'interrupted' }));
    expect(cut).toMatchObject({ previous: null, notCompared: 'This crawl did not finish, so it is not compared.' });
    expect(read(save({ day: 5, status: 'running' })).notCompared).toBe('This crawl is still running, so it is not compared.');
    expect(cut.notice).toContain('was interrupted');
  });
});

describe('the command and the API', () => {
  let server: Server;
  let base: string;
  let id: string;
  beforeEach(async () => {
    save({ day: 1 });
    id = save({ day: 2 });
    ({ server } = createServer({ routes: createSiteReportRoutes({ db: () => db }), token: 'token' }));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => new Promise((done) => server.close(done)));
  const get = (address: string) => fetch(`${base}/api/audits/${address}`, { headers: { 'X-SEOmator-Token': 'token', connection: 'close' } });
  async function said(options = {}, target = id) {
    const out: string[] = [];
    const err: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((text) => void err.push(String(text)));
    vi.spyOn(console, 'log').mockImplementation((text) => void out.push(String(text)));
    const write = vi.spyOn(process.stdout, 'write').mockImplementation((text) => (out.push(String(text)), true));
    await runReports(target, { format: 'json', delimiter: 'comma', ...options });
    write.mockRestore();
    return { out: out.join(''), err: err.join('') };
  }

  it('give the same answer for the same question', async () => {
    const same = async (query: string, options: object, target?: string) => expect(await (await get(`${id}/reports${query}`)).json(), query).toEqual(JSON.parse((await said(options, target)).out));
    await same('', {});
    await same('', {}, 'https://shop.test/any');
    await same('?section=links,ai&against=none&top=50', { section: 'links,ai', against: 'none', top: 50 });
    const { sections, previous } = (await (await get(`${id}/reports?section=links,ai&against=none`)).json()) as SiteReports;
    expect(sections.map((one) => one.id)).toEqual(['links', 'ai']);
    expect(previous).toBeNull();
  });

  it('refuse what cannot be answered', async () => {
    for (const query of ['section=nothing', 'against=2020-01-01-aaaaaa', 'top=0', 'top=many']) expect((await get(`${id}/reports?${query}`)).status, query).toBe(400);
    for (const what of ['reports', 'reports.csv']) expect((await get(`2020-01-01-aaaaaa/${what}`)).status).toBe(404);
    for (const options of [{ section: 'nothing' }, { against: '2020-01-01-aaaaaa' }]) {
      process.exitCode = undefined;
      const { out, err } = await said(options);
      expect(JSON.parse(`${out}${err}`)).toMatchObject({ code: 'invalid-option', message: expect.any(String) });
      expect(process.exitCode).toBe(2);
    }
  });

  it('write a CSV with a record for each number', async () => {
    const answer = await get(`${id}/reports.csv?section=pages,links&delimiter=tab`);
    expect(answer.headers.get('content-disposition')).toContain(`shop.test-reports-${id}.tsv`);
    const text = Buffer.from(await answer.arrayBuffer()).toString('utf8');
    expect(text).toBe(siteReportsCsv(read(id, { sections: ['pages', 'links'] }), '\t'));
    expect(text).toBe((await said({ format: 'csv', section: 'pages,links', delimiter: 'tab' })).out);
    const rows = parse(text, { bom: true, columns: true, delimiter: '\t', record_delimiter: '\r\n' }) as Array<Record<string, string>>;
    expect(rows.find((row) => row['ID'] === 'broken')).toMatchObject({ Section: 'pages', Chart: '', Value: '1', Previous: '1', Difference: '0', Filters: 'redirects=0 status=4xx,5xx' });
    expect(rows.filter((row) => row['Chart'] === 'status-by-depth' && row['Row'] === '1 click' && row['ID'] === '2xx')).toMatchObject([{ Of: '11' }]);
  });

  it('print every section with its numbers', async () => {
    const { out } = await said({ format: 'table', section: 'pages,speed' });
    expect(out).toMatch(/HTML pages\s+7/);
    expect(out).toMatch(/Slow LCP\s+not known/);
    expect(out).toContain('200 to 500 ms');
    // A name of ours is never cut
    expect(out).toContain('Neither: the start page, or named by a redirect, canonical or hreflang ');
    expect(out).toContain('No path of links from the start page ');
    expect((await said({ format: 'table', section: 'pages', against: 'none' })).out).toContain('Not compared with another audit.');
  });
});
