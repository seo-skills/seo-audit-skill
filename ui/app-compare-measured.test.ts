// @vitest-environment jsdom
/** Pages nobody touched, read by two versions of a rule: Compare says the measurement changed, and calls nothing there a fix */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PageRecord } from '../src/site/page-record.js';
import { saveAuditToDatabase } from '../src/storage/save-audit.js';
import { HtmlRecorder } from '../src/storage/html-recorder.js';
import { makeAuditResult, tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import type { AuditRunOptions } from '../src/types.js';
import { forgetEntries } from './lib/entry-store.js';
import { $, click, close, open, settle, text, until, useApp } from './test-app.js';

const WORDS = 'content-word-count';
const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);

const record = (position: number, url: string, wordCount: number, text: string): PageRecord => ({
  position, url, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null, contentType: 'text/html', depth: 1,
  indexability: 'indexable', indexabilityReason: null, nofollow: false, title: 't', description: null, h1: null, canonical: null, lang: 'en', pageKind: null, wordCount,
  responseMs: 1, sizeBytes: 1, images: 0, inlinks: 2, outlinks: 0, externalLinks: 0, inSitemap: null, contentHash: text, mainHash: text, render: 'off', lcpMs: null, cls: null, inpMs: null,
  fcpMs: null, ttfbMs: null, tbtMs: null, domNodes: 1, metrics: {},
});

interface Page {
  warns: boolean;
  /** null: not stored */
  html: string | null;
}

function audited(site: string, day: number, pages: readonly Page[], { crawl = true, words = 100, score = 80, title = 't' } = {}): string {
  const urls = pages.map((_, i) => `${site}${i || ''}`);
  const run = { crawl, maxPages: 300, concurrency: 3, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 30_000 } as AuditRunOptions;
  const outcomes = pages.map(({ warns }, i) => ({ pageUrl: urls[i]!, status: warns ? ('warn' as const) : ('pass' as const) }));
  const { auditId } = saveAuditToDatabase(makeAuditResult(site, { content: { [WORDS]: outcomes } }, score), { db, run, pages: urls.map((url, i) => ({ ...record(i, url, words, `${words} ${pages[i]!.html}`), title })) });
  db.getDb().prepare('UPDATE audits SET started_at = ? WHERE audit_id = ?').run(`2026-12-0${day}T10:00:00.000Z`, auditId);
  const html = HtmlRecorder.begin(db.html, { save: true, rendered: false, crawlsPerSite: 9, maxBytes: 1e9 }, { auditId, url: site, crawl })!;
  for (const [i, { html: source }] of pages.entries()) if (source !== null) html.add(urls[i]!, () => ({ source: `<p>${source}</p>` }));
  html.finish();
  return auditId;
}

const page = (warns: boolean, html: string | null = 'as it was'): Page => ({ warns, html });
let all: string;
let some: string;
let unknown: string;
let titled: string;
let single: string;
beforeAll(() => {
  // Two resolved, one new, one still there, and the HTML of none changed
  const lamps = audited('https://shop.test/', 1, [page(true), page(true), page(false), page(true)]);
  all = `${audited('https://shop.test/', 2, [page(false), page(false), page(true), page(true)], { words: 90, score: 85 })}/${lamps}`;
  // Three resolved: one edited, one the same, one not known
  const trend = audited('https://trend.test/', 1, [page(true), page(true), page(true, null), page(false)]);
  some = `${audited('https://trend.test/', 2, [page(false, 'edited'), page(false), page(false, null), page(false)], { score: 85 })}/${trend}`;
  const x = audited('https://x.test/', 1, [page(true, null), page(false, null)]);
  unknown = `${audited('https://x.test/', 2, [page(false, null), page(false, null)])}/${x}`;
  const panel = audited('https://panel.test/', 1, [page(false), page(false, 'as it was')]);
  titled = `${audited('https://panel.test/', 2, [page(false), page(false, 'edited')], { title: 'Another' })}/${panel}`;
  audited('https://example.com/', 1, [page(true)], { crawl: false });
  single = audited('https://example.com/', 2, [page(false)], { crawl: false });
});
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
});
afterEach(close);

const SAID = /On (\d+) pages? the page did not change; the measurement did\./;
const shown = async (pair: string) => {
  await open(`/compare/${pair}`);
  await until(() => $('.compare-line'));
  return text('#screen')!;
};
const green = (inside: string) => [...document.querySelectorAll<HTMLElement>(`${inside} [style*="--color-pass"], ${inside} [style*="--color-fail"]`)];
/** Opens a closed row, which draws its content then */
const opened = async (id: string) => {
  const row = $<HTMLDetailsElement>(`#${id}`)!;
  expect(row.open).toBe(false);
  row.open = true;
  await settle(50);
  return row;
};
const rows = () => document.querySelectorAll('#changed-pages-table [data-page]').length;

describe('a comparison of pages that did not change', () => {
  it('says so once at the top, and its number opens a list of as many pages', async () => {
    const said = await shown(all);
    expect(SAID.exec(said)![1]).toBe('4');
    expect(said.match(/the page did not change/g)).toHaveLength(1);
    const link = [...document.querySelectorAll<HTMLAnchorElement>('[role=note] a')].find((one) => one.textContent === '4 pages')!;
    await open(link.getAttribute('href')!);
    await until(() => $<HTMLDetailsElement>('#changed-pages')?.open && rows() > 0);
    await settle(150);
    expect(rows()).toBe(4);
    expect(text('#changed-pages')).toContain('Same HTML, measured differently');
    expect(text('#changed-pages-table')).toContain('(HTML the same)');
    expect(green('#changed-pages-table')).toEqual([]);
  });

  it('has no green and no red for what only the measurement moved', async () => {
    await shown(all);
    expect(text('.compare-line')).toContain('2 page issues resolved on 2 pages, all only measured differently');
    expect(text('.compare-line')).toContain('1 new on 1 page, only measured differently');
    expect(green('.compare-line')).toEqual([]);
    expect(green('.moved')).toEqual([]);
    expect(document.querySelectorAll('.moved [data-way="better"], .moved [data-way="worse"]')).toHaveLength(0);
    expect(text('.moved-row')).toContain('only measured differently');
  });

  it('names the values and rules in a closed row', async () => {
    await shown(all);
    const row = await opened('measured-differently');
    expect(row.querySelector('summary')!.textContent).toContain('4 pages');
    expect(row.textContent).toMatch(/Words.*differs on 4 pages/);
    expect(row.textContent).toContain('resolved on 2 pages, appeared on 1 page');
    expect(row.textContent).not.toMatch(/not known/i);
  });
});

it('a fix beside it stays green, with the part that is none, and what is not known is not called the same', async () => {
  const said = await shown(some);
  expect(SAID.exec(said)![1]).toBe('1');
  expect(text('.compare-line')).toContain('3 page issues resolved on 3 pages, 1 of them only measured differently');
  expect(green('.compare-line')).toHaveLength(1);
  expect(text('.moved-row')).toContain('some resolved only measured differently');
  expect($('.moved [data-way="better"]')).toBeTruthy();
  expect($('#measured-differently summary')!.textContent).toContain('1 page; not known on 1 page');
  // The name of an issue can have a number of its own
  expect($('.moved-name .text-xs')!.textContent).not.toMatch(/\d/);
  expect(document.querySelectorAll('.moved-row:first-child .chart-side .figure')).toHaveLength(2);
  await click($('.moved-row')!);
  expect(text('.moved-detail')).toContain('1 of them with the same HTML: measured differently, not fixed');
  expect(text('.moved-detail')).toContain('On 1 page it is not known whether the page changed or the measurement.');
  expect($('#checks-that-changed summary')!.textContent).toContain('1 better');
  // The other pages that changed are not in the list its sentence opens
  await open(`/compare/${some}?html=same`);
  await until(() => rows() > 0);
  await settle(150);
  expect(rows()).toBe(1);
});

it('where nothing is known, only that is said', async () => {
  const said = await shown(unknown);
  expect(said).not.toMatch(SAID);
  expect(said).not.toContain('only measured differently');
  expect($('#measured-differently summary')!.textContent).toContain('Not known on 1 page');
  expect((await opened('measured-differently')).textContent).toContain('On 1 page it is not known whether the page changed or the measurement');
  expect(green('.compare-line')).toHaveLength(1);
});

it('a check is not improved when only the measurement moved it, on Compare and on the report', async () => {
  await open(`/compare/${single}`);
  await until(() => $('.compare-line'));
  expect($('#checks-that-changed summary')!.textContent).toContain('1 check: 1 only measured differently');
  expect((await opened('checks-that-changed')).textContent).toContain('Neither fixed nor worse.');
  expect(green('#checks-that-changed')).toEqual([]);
  await open(`/audits/${all.split('/')[0]}`);
  await until(() => text('[aria-label="Score"]')?.includes('resolved'));
  expect(text('[aria-label="Score"]')).toContain('2 pages with an issue resolved, only measured differently');
  expect(green('[aria-label="Score"]').filter((one) => /[▲▼]/.test(one.textContent!) && !one.closest('[data-moved]'))).toEqual([]);
  await open(`/audits/${some.split('/')[0]}`);
  await until(() => text('[aria-label="Score"]')?.includes('resolved'));
  // Its number is of pages, and the part of issues
  expect(text('[aria-label="Score"]')).toContain('3 pages with an issue resolved, 1 of 3 issues only measured differently');
  expect(green('[aria-label="Score"]').some((one) => one.textContent!.includes('▼'))).toBe(true);
});

it('says what the bar of pages counts, so that it does not deny the sentence above it', async () => {
  const said = async (pair: string) => {
    await shown(pair);
    await until(() => [...document.querySelectorAll('p')].some((one) => one.textContent!.startsWith('Changed counts')));
    return [...document.querySelectorAll('p')].find((one) => one.textContent!.startsWith('Changed counts'))!;
  };
  const line = await said(all);
  expect(line.textContent).toBe('Changed counts a page when anything read of it differs, its issues and numbers too. Among them are the 4 pages whose HTML is the same.');
  expect(line.querySelector('a')!.getAttribute('href')).toContain('html=same');
  expect((await said(unknown)).textContent).toBe('Changed counts a page when anything read of it differs, its issues and numbers too.');
});

describe('one page of it, in the panel', () => {
  const panel = async (pair: string, path: string, section: string) => {
    const [later, earlier] = pair.split('/');
    const site = { [all]: 'https://shop.test/', [some]: 'https://trend.test/', [titled]: 'https://panel.test/' }[pair]!;
    await open(`/audits/${later}/pages?${new URLSearchParams({ page: site + path, section, against: earlier! })}`);
    await until(() => /Issues found:|Changed since/.test(text('.panel-content') ?? '') && !text('.panel-content')!.includes('Comparing'));
    return text('.panel-content')!;
  };

  it('says the same sentence and calls nothing edited or fixed', async () => {
    const said = await panel(all, '', 'changes');
    expect(said).toContain('The page did not change; the measurement did.');
    expect(said).toContain('The main content was read differently, not edited.');
    expect(said).not.toContain('in the page itself');
    expect(said).toMatch(/90 \(HTML the same\)/);
    expect(said).toMatch(/Resolved 1.*Passes \(HTML the same\)/);
    expect(green('.panel-content')).toEqual([]);
    const short = await panel(all, '', 'overview');
    expect(short).toContain('The page did not change; the measurement did.');
    expect(short).toContain('The text was read differently, not edited.');
    expect(short).toContain('1 fewer than in the audit compared with, only measured differently');
    expect(green('.panel-cells')).toEqual([]);
  });

  it('stays as it was for a page that did change', async () => {
    const said = await panel(some, '', 'changes');
    expect(said).toContain('The main content was edited.');
    expect(said).toContain('in the page itself');
    expect(said).not.toMatch(/HTML the same|measurement/);
    expect(green('.panel-content')).toHaveLength(1);
    const short = await panel(some, '', 'overview');
    expect(short).toContain('The text was edited.');
    expect(short).not.toMatch(/measur/);
    expect(green('.panel-cells')).toHaveLength(1);
  });

  it('does not call a title changed where only the reading of it was', async () => {
    expect(await panel(titled, '', 'overview')).toContain('Title read differently.');
    expect(await panel(titled, '1', 'overview')).toContain('Title changed.');
  });

  it('says that it is not known where the HTML is not stored, and never that it is the same', async () => {
    for (const section of ['changes', 'overview']) {
      const said = await panel(some, '2', section);
      expect(said).toContain('It is not known whether the page changed or the measurement');
      expect(said).not.toMatch(/HTML the same|did not change|measured differently/);
    }
    expect(green('.panel-cells')).toHaveLength(1);
  });
});

it('a score that only the measurement moved is neither better nor worse', async () => {
  const mark = () => $<HTMLElement>('.compare-delta > span')!;
  await shown(all);
  expect(mark().textContent).toContain('but every issue that moved was only measured differently');
  expect(mark().style.color).toBe('var(--color-text-muted)');
  await shown(some);
  expect(mark().style.color).toBe('var(--color-pass)');
  const moved = async (pair: string) => {
    await open(`/audits/${pair.split('/')[0]}`);
    await until(() => text('[aria-label="Score"]')?.includes('resolved'));
    return $('[data-moved]')!;
  };
  expect((await moved(all)).textContent).toContain('only measured differently');
  expect((await moved(some)).textContent).not.toContain('measured');
  // One page is compared by its checks, and by the same words
  await open(`/audits/${single}`);
  await until(() => text('[aria-label="Score"]')?.includes('only measured differently'));
  expect(text('[aria-label="Score"]')).toContain('1 check got better, only measured differently');
});

it('has every filter in force named by what it shows, for whoever says it aloud', async () => {
  for (const filters of ['html=same', `rule=${WORDS}&issue=resolved`, 'urls=both']) {
    await open(`/compare/${all}?${filters}`);
    await until(() => $('#changed-pages-table'));
    const chips = [...document.querySelectorAll('#changed-pages button[aria-label]')].filter((one) => one.textContent!.includes('×'));
    expect(chips.length, filters).toBe(filters.split('&').length);
    for (const chip of chips) expect(chip.getAttribute('aria-label')).toContain([...chip.querySelectorAll('span:not([aria-hidden])')].map((one) => one.textContent).join(' '));
  }
});
