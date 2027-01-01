// @vitest-environment jsdom
/** Nothing the engine answers may be missing from the overview: every section of a stored crawl, opened row by row and as tables, against the answer itself and the lists its numbers open */
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { listAuditFiles } from '../src/dashboard/files.js';
import { listAllLinks } from '../src/dashboard/links.js';
import { listAuditPages } from '../src/dashboard/pages.js';
import { getSiteReports } from '../src/dashboard/site-reports.js';
import { listDuplicateGroups } from '../src/dashboard/site-views.js';
import type { AllLinksQuery } from '../src/storage/audits-db/links-model.js';
import type { FileQuery } from '../src/storage/audits-db/files-model.js';
import type { SiteFiles } from '../src/storage/audits-db/site-files.js';
import type { ReportSectionId, ReportTarget } from '../src/storage/audits-db/site-reports-model.js';
import type { DuplicateQuery } from '../src/storage/audits-db/site-views-model.js';
import { filesOf, tempDatabase, type PageOutcome } from '../src/storage/audits-db/test-fixtures.js';
import { forgetEntries } from './lib/entry-store.js';
import { httpApi } from './lib/http-api.js';
import { LEAD, isEmpty, sameEverywhere, viewOf } from './lib/overview-view.js';
import { SECTION_IDS, linkOf, targetHref } from './lib/site-reports.js';
import { linksHref } from './lib/site-view-links.js';
import { $, click, close, open, settle, until, useApp } from './test-app.js';
import { linkTarget, pageLink, store, type StoredSite } from './test-site.js';

const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);
// The engine itself, without the server's route
vi.spyOn(httpApi, 'getSiteReports').mockImplementation(async (auditId, query) => getSiteReports(db, auditId, query));
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
});
afterEach(close);

const S = 'https://shop.test/';
const X = 'https://other.test/';
const measured = { h1_count: 1, title_px: 300, title_length: 20, description_length: 90, description_px: 500, html_transfer_bytes: 9_000 };
const moved = { state: 'redirect', indexability: 'redirect', firstStatus: 301, redirects: 1, title: null, contentType: null, wordCount: null, responseMs: null, sizeBytes: null, metrics: {} } as const;
const PAGES: StoredSite['pages'] = [
  [S, { metrics: measured, inSitemap: true, description: 'Home', h1: 'Home', canonical: S, inlinks: 2, outlinks: 3, externalLinks: 2, render: 'done', lcpMs: 900, cls: 0.01 }],
  [`${S}a`, { metrics: { ...measured, h1_count: 2 }, inSitemap: true, title: 'Twin', wordCount: 90, responseMs: 900, lang: 'de', contentHash: 'same', inlinks: 1, render: 'done', lcpMs: 3_000, cls: 0.2 }],
  [`${S}b`, { metrics: measured, inSitemap: false, title: 'Twin', wordCount: 250, responseMs: 2_000, lang: '', contentHash: 'same', depth: 2, inlinks: 1, render: 'done', lcpMs: 5_000, cls: 0.4 }],
  [`${S}c`, { metrics: {}, inSitemap: true, title: '', indexability: 'noindex', nofollow: true, depth: 2 }],
  [`${S}old`, { ...moved, redirectTarget: `${S}a`, finalUrl: `${S}a`, inlinks: 1 }],
  [`${S}older`, { ...moved, firstStatus: 302, redirects: 2, redirectTarget: `${S}old`, finalUrl: `${S}a`, depth: 3 }],
  [`${S}lost`, { ...moved, statusCode: 404, redirectTarget: `${S}gone`, finalUrl: `${S}gone` }],
  [`${S}gone`, { state: 'audited', statusCode: 404, firstStatus: 404, indexability: 'error', title: null, wordCount: null, inlinks: 2 }],
  [`${S}dead`, { state: 'error', statusCode: 0, firstStatus: 0, error: 'timed out', indexability: 'error', title: null, contentType: null, wordCount: null, responseMs: null, depth: null }],
];
const each = (found: Record<string, PageOutcome['status']>): PageOutcome[] => [S, `${S}a`, `${S}b`, `${S}c`].map((pageUrl) => ({ pageUrl, status: found[pageUrl] ?? 'pass' }));
const site: StoredSite = {
  site: S,
  day: 10,
  pages: PAGES,
  rules: {
    social: { 'social-og-title': each({ [`${S}a`]: 'fail' }), 'social-og-image': each({ [`${S}b`]: 'warn' }), 'social-og-image-size': each({ [S]: 'warn' }) },
    i18n: { 'i18n-hreflang': each({ [`${S}b`]: 'warn' }) },
  },
  links: {
    [S]: [pageLink(`${S}a`, 'A', { navigation: true }), pageLink(`${S}b`, 'B'), pageLink(`${S}gone`, 'Gone', { nofollow: true }), pageLink(`${S}old`, ''), pageLink(`${X}x`, 'X', { internal: false, sponsored: true }), pageLink(`${X}gone`, 'Y', { internal: false })],
    [`${S}a`]: [pageLink(S, 'Home', { navigation: true }), pageLink(`${S}gone`, 'Gone'), pageLink('https://wall.test/', 'Wall', { internal: false, ugc: true })],
    [`${S}b`]: [pageLink(S, 'Home', { navigation: true })],
  },
  targets: [
    linkTarget(S), linkTarget(`${S}a`), linkTarget(`${S}b`), linkTarget(`${S}old`), linkTarget(`${S}gone`, { check: 'broken', status: 404 }),
    linkTarget(`${X}x`, { internal: false }), linkTarget(`${X}gone`, { internal: false, check: 'broken', status: 410 }), linkTarget('https://wall.test/', { internal: false, check: 'unverified', status: 999 }),
  ],
  used: filesOf(S),
  files: {
    robots: { url: `${S}robots.txt`, origin: S.slice(0, -1), outcome: 'ok', status: 200, content: 'User-agent: GPTBot\nUser-agent: PerplexityBot\nDisallow: /\n' },
    sitemap: { urls: [], entries: [], sources: [], isIndex: false, skippedSitemaps: 0, documents: [], complete: true, gaps: [] },
  } as unknown as SiteFiles,
};
store(db, { ...site, day: 3, pages: PAGES.slice(0, 5) });
const crawl = store(db, site);
/** One page, with nothing but its checks */
const bare = store(db, { site: 'https://bare.test/', day: 5, pages: [['https://bare.test/']], rules: { core: { 'core-h1-present': [{ pageUrl: 'https://bare.test/', status: 'pass' }] } } });

const screen = () => $('#report-section')!;
const all = (selector: string, within: ParentNode = screen()) => [...within.querySelectorAll<HTMLElement>(selector)];
const show = async (id: string, section: ReportSectionId) => {
  await open(`/audits/${id}/overview?section=${section}`);
  await until(() => $('#report-section[aria-busy=false]') && !screen().textContent!.startsWith('Reading'));
};
const openAll = async () => {
  for (const row of all('details > summary')) await click(row);
  await settle();
};
const sectionOf = (id: string, section: ReportSectionId) => getSiteReports(db, id, { sections: [section] })!.sections[0]!;
const chartAt = (id: string) => $(`[data-chart="${CSS.escape(id)}"], [data-part-of="${CSS.escape(id)}"]`);
const links = (within: ParentNode) => all('a[href]', within).map((one) => one.getAttribute('href')!);

/** The rows of the list a number opens */
function rowsOf(id: string, { view, ...to }: ReportTarget): number {
  if ('filters' in to) return listAuditPages(db, id, { filters: to.filters, limit: -1 })!.total;
  const { withoutAnchor, ...query } = to.query;
  if (view === 'links') return listAllLinks(db, id, { ...query, ...(withoutAnchor && { withoutAnchor: true }), limit: -1 } as AllLinksQuery)!.total;
  if (view === 'files') return listAuditFiles(db, id, { ...(query as FileQuery), limit: -1 })!.total;
  return listDuplicateGroups(db, id, { ...(query['kind'] && { kinds: [query['kind']] }), ...(query['state'] && { state: query['state'] }), limit: -1 } as DuplicateQuery)!.total;
}

it.each(SECTION_IDS)('has every figure and chart of %s, at most three of them open', async (name) => {
  const section = sectionOf(crawl, name);
  expect(section.charts.length + section.figures.length).toBeGreaterThan(0);
  await show(crawl, name);
  expect(all('[data-chart]').filter((one) => !one.closest('details')).length).toBeLessThanOrEqual(3);
  await openAll();
  const { placeOf } = viewOf(section);

  for (const chart of section.charts) {
    const drawn = chartAt(chart.id);
    expect(drawn, chart.id).not.toBeNull();
    // Its numbers lead to their lists, each as long as the number
    if (isEmpty(chart) || chart.unit === 'bytes') continue;
    for (const bar of chart.bars) {
      const to = linkOf(crawl, bar);
      if (!to || (chart.kind === 'coverage' && !sameEverywhere(chart) && bar.tone === 'neutral' && bar.value === (bar.total ?? chart.total))) continue;
      expect(links(drawn!), `${chart.id}/${bar.id}`).toContain(to);
      expect(rowsOf(crawl, bar.target!), `${chart.id}/${bar.id}`).toBe(bar.value);
    }
  }
  // So do the parts of each row
  for (const chart of section.charts.filter((one) => !sameEverywhere(one)))
    for (const part of (chart.rows ?? []).flatMap((row) => row.bars)) {
      const to = linkOf(crawl, part);
      if (to) expect(links(chartAt(chart.id)!), `${chart.id}/${part.id}`).toContain(to);
    }
  for (const figure of section.figures) {
    const place = placeOf.get(figure.id);
    const own = $(`[data-figure="${figure.id}"]`);
    if (own) {
      if (figure.value) expect(own.textContent, figure.id).toContain(figure.value.toLocaleString('en-US'));
      else if (figure.value === null) expect(own.closest('li')!.textContent).toContain('Not in this audit');
      if (figure.value && figure.target) expect(links(own), figure.id).toEqual([targetHref(crawl, figure.target)]);
    } else {
      // It is a bar of this chart
      expect(place, figure.id).toBeTruthy();
      expect(figure.value, figure.id).not.toBeNull();
    }
  }

  // As a table a chart has every number, also those that are 0
  for (const toggle of all('.overview-toggle')) await click(toggle);
  for (const chart of section.charts.filter((one) => !isEmpty(one))) {
    const drawn = chartAt(chart.id)!;
    if (chart.rows?.length) expect(all('[data-row]', drawn).length, chart.id).toBeGreaterThanOrEqual(chart.rows.length);
    else expect(all('[data-bar]', drawn).map((row) => row.dataset.bar), chart.id).toEqual(chart.bars.map(({ id }) => id));
  }
});

it('has the broken targets, the hosts and Link Score in their places', async () => {
  await show(crawl, 'links');
  const target = await until(() => $('[data-chart="broken-targets"] .chart-rows'));
  expect(links(target)).toEqual([linksHref(crawl, { scope: 'internal', target: `${S}gone` })]);
  const list = links($('[data-chart="broken-targets"]')!).at(-1)!;
  expect(list).toBe(`/audits/${crawl}/links?list=targets&scope=internal&check=broken`);
  expect(target.querySelectorAll('li')).toHaveLength(listAllLinks(db, crawl, { list: 'targets', scope: 'internal', check: 'broken' })!.total);
  await openAll();
  await until(() => document.getElementById('more-external')!.textContent!.includes('other.test/gone'));
});

it.each(SECTION_IDS)('says what is missing from %s of an audit that knows little, and never 0 for it', async (name) => {
  const section = sectionOf(bare, name);
  await show(bare, name);
  await openAll();
  for (const chart of section.charts) expect(chartAt(chart.id), chart.id).not.toBeNull();
  for (const { id, value } of section.figures.filter((one) => one.value === null)) {
    expect(value).toBeNull();
    const said = $(`[data-figure="${id}"]`)!.closest('li')!.textContent!;
    expect(said).toContain('Not in this audit');
    expect(said).not.toMatch(/(?<!H)\d/);
  }
  for (const note of section.notes) expect(screen().textContent).toContain(note);
});

it('names a place for every chart it opens', () => {
  const known = new Set(['status', 'broken-targets', 'tags', 'language', 'hreflang-use', 'crawlers']);
  for (const name of SECTION_IDS) {
    const has = new Set(sectionOf(crawl, name).charts.map(({ id }) => id));
    for (const id of LEAD[name]!) expect(has.has(id) || known.has(id), `${name}/${id}`).toBe(true);
  }
});
