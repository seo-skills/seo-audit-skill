/**
 * The overview of a crawl as it is drawn from the engine's answer: every
 * number with its list, what is not known, and charts that say in text what
 * they show in length.
 */
import { describe, expect, it, vi } from 'vitest';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { ReportBar, ReportChart as Chart, ReportSectionId } from '../../src/storage/audits-db/site-reports-model.js';
import type { SiteReportsDto } from '../../electron/shared/ipc-types.js';
import { ReportTable } from '../components/site-views/ReportChart.js';
import { ReportSection } from '../components/site-views/ReportSection.js';
import { httpApi } from '../lib/http-api.js';
import { getReads } from '../lib/api-client.js';
import { SECTION_IDS, changeOf, fillsOf, lengthOf, overviewAddress, shareOf, targetHref, wideCharts } from '../lib/site-reports.js';
import { SHOP_REPORTS } from '../test-reports.js';
import { Overview } from './OverviewPage.js';

const ID = SHOP_REPORTS.auditId;
const draw = (element: ReactElement) => renderToStaticMarkup(createElement(MemoryRouter, null, element));
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const overview = (section: ReportSectionId, more: Partial<SiteReportsDto> = {}, against: string | null = null) => draw(createElement(Overview, { reports: { ...SHOP_REPORTS, ...more }, section, against, onMore: () => {} }));
/** The part of the markup with this mark on it, up to the end of its element */
const part = (html: string, mark: string, tag: string) => {
  const from = html.indexOf(mark);
  expect(from, mark).toBeGreaterThan(0);
  return html.slice(from, html.indexOf(`</${tag}>`, from));
};
const figure = (html: string, id: string) => part(html, `data-figure="${id}"`, 'li').replace(/^[^>]*>/, '');
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map(([, href]) => decodeURIComponent(href!.replaceAll('&amp;', '&').replaceAll('+', ' ')));
const sectionOf = (id: ReportSectionId) => SHOP_REPORTS.sections.find((one) => one.id === id)!;
const chartOf = (section: ReportSectionId, id: string) => sectionOf(section).charts.find((one) => one.id === id)!;
const drawn = (chart: Chart, more = {}) => draw(createElement(ReportTable, { auditId: ID, chart, compared: true, title: `chart-${chart.id}`, ...more }));
/** A chart as it is first seen: in a section the engine has just learned, so it stands in a closed row unless it is in `LEAD` */
const lead = (section: ReportSectionId, chart: Chart, more = {}) => draw(createElement(ReportSection, { auditId: ID, section: { ...sectionOf(section), figures: [], notes: [], charts: [chart] }, compared: true, ...more }));

describe('the address of the overview', () => {
  it('names the section, the audit to compare with and the length of the rankings', () => {
    const read = (query: string) => overviewAddress(new URLSearchParams(query));
    expect(read('')).toEqual({ section: 'glance', against: null, long: false, query: {} });
    expect(read('section=links&against=2026-12-01-aaaaaa&top=50')).toEqual({ section: 'links', against: '2026-12-01-aaaaaa', long: true, query: { sections: ['links'], against: '2026-12-01-aaaaaa', top: 50 } });
    expect(read('section=pages').query).toEqual({ sections: ['pages'] });
    expect(read('against=none').query).toEqual({ against: null });
    // What is no section, or no length, is not asked for
    expect(read('section=toString&top=-4')).toMatchObject({ section: 'glance', query: {} });
    expect(read('top=99999').query.top).toBe(50);
  });

  it('asks the server and the desktop app for the same', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (path: string) => {
      asked.push(path);
      return new Response(JSON.stringify(SHOP_REPORTS));
    });
    const query = { sections: ['links', 'ai'] as const, against: null, top: 50 };
    expect(await httpApi.getSiteReports(ID, query)).toEqual(SHOP_REPORTS);
    await httpApi.getSiteReports(ID);
    expect(asked).toEqual([`/api/audits/${ID}/reports?section=links%2Cai&against=none&top=50`, `/api/audits/${ID}/reports`]);

    vi.stubGlobal('window', { location: { href: '' } });
    await getReads().exportSiteReports(ID, { sections: ['pages'] }, 'semicolon');
    expect(window.location.href).toBe(`/api/audits/${ID}/reports.csv?section=pages&delimiter=semicolon`);
    const bridge = { getSiteReports: vi.fn(async () => SHOP_REPORTS), exportSiteReports: vi.fn(async () => undefined) };
    vi.stubGlobal('window', { electronAPI: bridge });
    await getReads().getSiteReports(ID, query);
    await getReads().exportSiteReports(ID, query, 'tab');
    expect([bridge.getSiteReports.mock.calls, bridge.exportSiteReports.mock.calls]).toEqual([[[ID, query]], [[ID, query, 'tab']]]);
    vi.unstubAllGlobals();
  });
});

describe('a number of the overview', () => {
  it('leads to the list it was counted from', () => {
    expect(targetHref('a', { view: 'pages', filters: ['status=4xx', 'depth=2'] })).toBe('/audits/a/pages?f=status%3D4xx&f=depth%3D2');
    expect(targetHref('a', { view: 'links', query: { kind: 'internal', anchor: 'Çanta & bag' } })).toBe('/audits/a/links?kind=internal&anchor=%C3%87anta+%26+bag');
    expect(targetHref('a', { view: 'duplicates', query: { kind: 'title', state: 'open' } })).toBe('/audits/a/duplicates?kind=title&state=open');
    expect(targetHref('a', { view: 'links', query: {} })).toBe('/audits/a/links');
    expect(hrefs(figure(overview('pages'), 'broken'))).toEqual([`/audits/${ID}/pages?f=final_status=4xx,5xx`]);
    // Of none there is no list to open
    expect(hrefs(figure(overview('redirects'), 'loops'))).toEqual([]);
    expect(hrefs(figure(overview('social'), 'og'))).toEqual([]);
  });

  it('is named when the audit does not hold it, and never 0', () => {
    const html = overview('links');
    expect(text(html)).toContain('Not in this audit: internal, nofollow .');
    expect(text(html)).toContain('this audit was made before it');
    // None now, and some before, is news
    expect(text(figure(overview('pages'), 'no-answer'))).toBe('0 without an answer ▼6 6 fewer than before');
    expect(text(overview('redirects'))).toContain('None in this audit: loops .');
    // The audit before did not hold it
    const more = { ...sectionOf('ai'), figures: [{ ...sectionOf('ai').figures[1]!, previous: null }] };
    expect(text(figure(overview('ai', { sections: [more] }), 'blocked'))).toBe('Warning: 2 crawlers blocked By robots.txt, on the start page');
  });

  it('gets better or worse only where a check calls it wrong', () => {
    expect(changeOf(12, 3, 'fail')).toEqual({ short: '▲9', words: '9 more than before', color: 'var(--color-fail)' });
    expect(changeOf(1_000, 412_906, 'warn')).toEqual({ short: '▼411,906', words: '411,906 fewer than before', color: 'var(--color-pass)' });
    expect(changeOf(12, 3, 'neutral')!.color).toBe('var(--color-text-secondary)');
    expect(changeOf(3, 3, 'fail')).toMatchObject({ short: '0', words: 'no change' });
    expect([changeOf(null, 3, 'fail'), changeOf(3, null, 'fail')]).toEqual([null, null]);
  });

  it('says with a shape and a word that it is wrong, and only where there is some', () => {
    expect(text(figure(overview('pages'), 'broken'))).toMatch(/^Fails: 277 broken pages/);
    expect(figure(overview('pages'), 'no-answer')).not.toContain('<svg');
  });
});

describe('what the numbers are compared with', () => {
  it('is said over them, with the way to the comparison', () => {
    expect(hrefs(overview('pages'))[0]).toBe(`/compare/${ID}/2026-12-24-shop00`);
    expect(text(overview('pages'))).toMatch(/Changes are since Dec 24, 2026, [^a]*, audit 2026-12-24-shop00 \. Compare the two audits/);
    const other = overview('pages', { previous: { ...SHOP_REPORTS.previous!, domain: 'other.test' } }, '2026-12-24-shop00');
    expect(text(other)).toContain('audit 2026-12-24-shop00 of other.test');
  });

  it('is nothing for a first crawl, or on request', () => {
    const first = overview('pages', { previous: null, notCompared: 'There is no earlier crawl of this site to compare with.' });
    expect(text(first)).toContain('There is no earlier crawl of this site to compare with.');
    expect(text(first)).not.toMatch(/not known before|Change|[▲▼]/);
    // A crawl that stopped has earlier ones, and is held against none of them
    const stopped = text(overview('pages', { previous: null, notCompared: 'This crawl did not finish, so it is not compared.' }));
    expect(stopped).toContain('This crawl did not finish, so it is not compared.');
    expect(stopped).not.toContain('no earlier crawl');
    const none = overview('links', { previous: null, notCompared: 'Not compared with another audit.' }, 'none');
    expect(text(none)).toContain('Not compared with another audit. Compare with the crawl before it');
    expect(hrefs(none)[0]).toBe(`/audits/${ID}/overview?section=links`);
  });
});

describe('a section with little to show', () => {
  it('has its reasons', () => {
    expect(text(overview('files'))).toContain('The files of this audit were not stored.');
    expect(text(overview('links', { sections: [] }))).toContain('This audit has nothing stored about this.');
    expect(text(overview('languages'))).toContain('None in this audit hreflang');
  });
});

describe('a chart of the overview', () => {
  const bars = (...values: number[]): ReportBar[] => values.map((value, i) => ({ id: `b${i}`, label: `Bar ${i}`, value, previous: null, tone: 'neutral', target: null }));

  it('is as long as its share of the whole, or of the longest where there is no whole', () => {
    const lengths = (kind: Chart['kind'], total: number) => bars(50, 25, 0).map((bar, _, all) => lengthOf({ kind, total, bars: all }, bar));
    expect(lengths('parts', 100)).toEqual([0.5, 0.25, 0]);
    expect(lengths('coverage', 200)).toEqual([0.25, 0.125, 0]);
    expect(lengths('ranking', 100)).toEqual([1, 0.5, 0]);
    expect(lengths('buckets', 100)).toEqual([1, 0.5, 0]);
    expect(lengthOf({ kind: 'parts', total: 0, bars: bars(0) }, bars(0)[0]!)).toBe(0);
    const own = { ...bars(5)[0]!, total: 20 };
    expect(lengthOf({ kind: 'coverage', total: 100, bars: [own] }, own)).toBe(0.25);
    expect(shareOf({ total: 100 }, own)).toBe(0.25);
  });

  it('writes the name, number, share and change of every bar', () => {
    const html = drawn(chartOf('indexability', 'reasons'));
    const row = (id: string) => text(part(html, `data-bar="${id}"`, 'tr').replace(/^[^>]*>/, ''));
    expect(row('canonicalised')).toBe('Canonical elsewhere 1,214 53% ▲174 174 more than before');
    expect(row('error')).toBe('Fails: Error 277 12% ▼24 24 fewer than before');
    expect(html.match(/<th scope="row"/g)).toHaveLength(5);
    expect(html).toContain('aria-labelledby="chart-reasons"');
    expect(html.match(/aria-hidden="true" class="report-track/g)).toHaveLength(5);
  });

  it('says how many rows a ranking leaves out, and offers more while there are', () => {
    expect(text(drawn(chartOf('links', 'anchors')))).not.toContain('Share');
    const languages = { ...chartOf('links', 'anchors'), id: 'languages' };
    expect(text(lead('languages', languages, { onMore: () => {} }))).toContain('8,214 more are not shown. Show more');
    expect(text(lead('languages', languages))).toMatch(/8,214 more are not shown\.$/);
    expect(text(lead('languages', { ...languages, more: 0 }))).not.toContain('not shown');
  });

  it('cuts long addresses apart, and copies them whole', () => {
    const html = drawn(chartOf('links', 'most-linked'));
    const urls = [...html.matchAll(/data-url="([^"]+)"/g)].map(([, url]) => url!.replaceAll('&amp;', '&'));
    expect(urls).toEqual(chartOf('links', 'most-linked').bars.map(({ label }) => label));
    expect(text(html)).toContain('/çanta');
    // A name that only starts like an address is a name
    expect(drawn({ ...chartOf('links', 'anchors'), bars: [{ ...bars(3)[0]!, label: 'http://' }] })).toContain('http://');
  });

  it('puts the parts of each row in a table of their own, every number a way to its list', () => {
    const html = drawn(chartOf('pages', 'status-by-depth'));
    const row = (id: string) => part(html, `data-row="${id}"`, 'tr').replace(/^[^>]*>/, '');
    expect(text(row('4'))).toBe('Depth 4 3,666 3,214 301 142 9');
    expect(hrefs(row('4'))[2]).toBe(`/audits/${ID}/pages?f=status=4xx&f=depth=4`);
    expect(row('4')).toContain('aria-label="142, 4xx, Depth 4"');
    expect(text(row('all'))).toMatch(/^All 12,480 11,609 93% ▲602/);
    // It can be scrolled with the keyboard
    expect(html).toMatch(/class="report-scroll" role="region"[^>]*tabindex="0"/);
    // A part the row does not have is not known to be 0
    const chart = chartOf('pages', 'status-by-depth');
    const short = drawn({ ...chart, rows: [{ ...chart.rows![0]!, bars: chart.rows![0]!.bars.slice(0, 1) }] });
    expect(text(part(short, 'data-row="0"', 'tr').replace(/^[^>]*>/, ''))).toBe('Depth 0 1 1 – – –');
  });

  it('tells parts of one tone apart without a colour', () => {
    expect([...fillsOf(chartOf('pages', 'status-by-depth').bars).values()]).toEqual([
      { tone: 'neutral', pattern: 0 }, { tone: 'neutral', pattern: 1 }, { tone: 'fail', pattern: 0 }, { tone: 'fail', pattern: 1 },
    ]);
  });

  it('is as wide as the page when it needs it, or would stand alone', () => {
    const of = (id: ReportSectionId) => wideCharts(SHOP_REPORTS.sections.find((one) => one.id === id)!.charts);
    expect(of('pages')).toEqual([true, false, false, true]);
    // The third has a name too long for half of the width, and the next would stand alone beside it
    expect(of('links')).toEqual([false, false, true, true, true]);
    expect(of('speed')).toEqual([true]);
  });
});

it('the reports the tests draw are ones the engine could give', () => {
  expect(SHOP_REPORTS.sections.map(({ id }) => id)).toEqual(SECTION_IDS);
  const add = (bars: ReportBar[]) => bars.reduce((sum, { value }) => sum + value, 0);
  for (const { charts } of SHOP_REPORTS.sections)
    for (const chart of charts.filter(({ kind }) => kind === 'parts' || kind === 'buckets')) {
      expect(add(chart.bars), chart.id).toBe(chart.total);
      for (const row of chart.rows ?? []) expect(add(row.bars), `${chart.id} ${row.id}`).toBe(row.total);
    }
});
