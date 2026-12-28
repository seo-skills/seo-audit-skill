// @vitest-environment jsdom
/** What the New audit form starts with, remembers, says and sends */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CAPABILITIES, RUN_LIMITS, normalizeRunArgs, type AuditRunArgs } from '../../src/dashboard/audit-session.js';
import { DEFAULTS, MOST_PAGES, renderCost, wholeSitePlan, type RunFormOptions } from '../lib/run-options.js';
import { crawlMore, rerunHref, rerunOptions } from '../lib/audit-state.js';
import type { AuditResult } from '../../src/types.js';
import { AuditRunner } from './AuditRunner.js';

const KEY = 'seomator:run-options';
let root: Root | null = null;
const onRun = vi.fn<(url: string, options: Omit<AuditRunArgs, 'url'>) => void>();

beforeAll(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // Newer versions of Node have an empty-handed localStorage of their own, which hides the document's
  vi.stubGlobal('localStorage', (globalThis as unknown as { jsdom: { window: Window } }).jsdom.window.localStorage);
});
beforeEach(() => {
  localStorage.clear();
  onRun.mockClear();
});
const shut = () => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
};
afterEach(shut);

function show(initialOptions?: Partial<RunFormOptions>, initialUrl = 'https://x.test/', capabilities: object | null = null): void {
  shut();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  const props = { isRunning: false, capabilities: capabilities as never, categories: null, project: null, onProjectChange: () => {}, initialUrl, onRun, onCancel: () => {} };
  act(() => root!.render(createElement(AuditRunner, { ...props, ...(initialOptions && { initialOptions }) })));
}
const labelled = (name: string) => [...document.querySelectorAll('label')].find((label) => label.textContent!.startsWith(name))!;
const input = (name: string) => labelled(name).querySelector('input')!;
const click = (element: HTMLElement) => act(() => element.click());
const row = (title: string) => document.querySelector(`section[aria-label="${title}"] :is(h2, h3) button`) as HTMLButtonElement | null;
/** A row inside More settings, opened */
const open = (title: string) => {
  if (!row(title)) click(row('More settings')!);
  click(row(title)!);
};
const type = (field: HTMLInputElement, text: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
const command = () => document.querySelector('pre')!.textContent!.replace(/\s+/g, ' ').trim();
const submit = () => act(() => document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
const stored = () => JSON.parse(localStorage.getItem(KEY)!) as Record<string, unknown>;

it('starts with the whole site, up to 1,000 pages, which the session takes', () => {
  show();
  const group = document.querySelector('[role=radiogroup]')!;
  expect(group.getAttribute('aria-label')).toBe('What to audit');
  expect(group.querySelectorAll('input[type=radio][name=audit-scope]')).toHaveLength(2);
  expect(input('Whole site').checked).toBe(true);
  expect(labelled('Whole site').textContent).toBe('Whole site, up to 1,000 pages, from links and the sitemap');
  expect(command()).toBe('seomator audit https://x.test/ --crawl -m 1000 --max-duration 3600');
  submit();
  const [url, options] = onRun.mock.calls[0]!;
  expect(normalizeRunArgs({ url, ...options }, DEFAULT_CAPABILITIES)).toMatchObject({ crawl: true, maxPages: 1000, maxDuration: 3600 });
  expect(MOST_PAGES).toBe(RUN_LIMITS.maxPages.max);
  // What a request that names no limit gets has not moved
  expect(normalizeRunArgs({ url }, DEFAULT_CAPABILITIES)).toMatchObject({ crawl: false, maxPages: 10 });
});

it('audits one page when asked to, and has no crawl settings then', () => {
  show();
  click(input('This page only'));
  expect(row('Crawl')).toBeNull();
  expect(document.body.textContent).not.toContain('Include subdomains');
  expect(command()).toBe('seomator audit https://x.test/');
  submit();
  expect(onRun.mock.calls[0]![1]).toMatchObject({ crawl: false });
  expect(onRun.mock.calls[0]![1]).not.toHaveProperty('maxPages');
});

it('says beside the choice what the settings make of it', () => {
  show();
  open('Crawl');
  type(input('Pages, at most'), '50');
  expect(labelled('Whole site').textContent).toContain('up to 50 pages, from links and the sitemap');
  expect(command()).toContain('-m 50');
  click(input('Check the URLs in the sitemap'));
  expect(labelled('Whole site').textContent).toContain('up to 50 pages, from links');
  expect(labelled('Whole site').textContent).not.toContain('sitemap');
  // The second needs the first
  expect(input('Also audit sitemap pages').disabled).toBe(true);
  expect(labelled('Also audit sitemap pages').textContent).toContain('Needs the sitemap check above.');
  expect(wholeSitePlan({ ...DEFAULTS, maxPages: 1 }, 'http://localhost:3000')).toBe('up to 1 page, from links and the sitemap');
  expect(wholeSitePlan(DEFAULTS, 'https://x.test/blog/post')).toBe('up to 1,000 pages, starting at this page, from links and the sitemap');
});

it('says what a browser costs a crawl of this size', () => {
  expect(renderCost(DEFAULTS)).toBe('1,000 pages would take about 42 minutes to 2.1 hours more. The crawl stops at its time limit, 1 hour.');
  expect(renderCost({ ...DEFAULTS, maxPages: 50 })).toBe('50 pages would take about 2 minutes to 6 minutes more.');
  // Six at once only when the pages are on other hosts too
  expect(renderCost({ ...DEFAULTS, concurrency: 6, includeSubdomains: true })).toContain('about 14 minutes to 2.1 hours more');
  show({ measureCwv: true, crawl: false });
  expect(document.body.textContent).not.toContain('would take about');
});

describe('options remembered from before', () => {
  const old = { ...DEFAULTS, crawl: false, maxPages: 10, staging: true, timeout: 45 };

  it('reads the old defaults as never chosen, once, and keeps the rest', () => {
    localStorage.setItem(KEY, JSON.stringify(old));
    show();
    expect(input('Whole site').checked).toBe(true);
    expect(command()).toBe('seomator audit https://x.test/ --crawl -m 1000 --max-duration 3600 --staging --timeout 45000');
    // Chosen now, it holds
    click(input('This page only'));
    expect(stored()).toMatchObject({ crawl: false, staging: true, timeout: 45, version: 2 });
    show();
    expect(input('This page only').checked).toBe(true);
    expect(command()).toBe('seomator audit https://x.test/ --staging --timeout 45000');
  });

  it('keeps a page limit somebody set, and a 10 set after the change', () => {
    localStorage.setItem(KEY, JSON.stringify({ ...old, maxPages: 50 }));
    show();
    expect(command()).toContain('--crawl -m 50 ');
    open('Crawl');
    type(input('Pages, at most'), '10');
    show();
    expect(command()).toContain('--crawl -m 10 ');
  });

  it('starts anew from an entry it cannot read', () => {
    for (const entry of ['null', '{', '7']) {
      localStorage.setItem(KEY, entry);
      show();
      expect(input('Whole site').checked).toBe(true);
    }
  });
});

it('runs a one-page audit again as one page, and does not make that the next choice', () => {
  const back = (result: Partial<AuditResult>) => rerunOptions(new URL(rerunHref('https://x.test/', result as AuditResult), 'https://y').searchParams);
  show(back({ run: { crawl: false, maxPages: 10, measureCwv: false } as AuditResult['run'], crawledPages: 1 }));
  expect(input('This page only').checked).toBe(true);
  submit();
  expect(onRun.mock.calls[0]![1]).toMatchObject({ crawl: false });
  // Stored before audits kept their options
  show(back({ crawledPages: 1 }));
  expect(input('This page only').checked).toBe(true);
  show(back({ run: { crawl: true, maxPages: 25, concurrency: 1 } as AuditResult['run'] }));
  expect(command()).toContain('-m 25 --concurrency 1');
  // A plain New audit after all of them
  show();
  expect(input('Whole site').checked).toBe(true);
  expect(command()).toContain('-m 1000');
});

it('has every other setting under one closed row, which names what was changed', () => {
  show({ measureCwv: true });
  expect(document.querySelectorAll('section h2 button')).toHaveLength(1);
  expect(row('More settings')!.textContent).toBe('More settingsall at their defaults');
  click(row('More settings')!);
  const titles = ['Crawl', 'Extra browser tests', 'Categories'];
  expect(titles.map((title) => row(title)!.getAttribute('aria-expanded'))).toEqual(['false', 'false', 'false']);
  const changed = (title: string) => [...row(title)!.querySelectorAll('strong')].map((one) => one.textContent);
  expect(titles.flatMap(changed)).toEqual([]);
  expect(row('Crawl')!.textContent!.replaceAll('\u00a0', ' ')).toBe('Crawl1,000 pages · 2 at once · 1 hour');
  show({
    measureCwv: true, mobile: true, phoneLayout: true, maxPages: 20, concurrency: 6, maxDuration: 1800, ignoreCrawlDelay: true, crawlSitemapUrls: false,
    categories: ['core', 'links'], staging: true, timeout: 60, save: false,
  });
  expect(changed('More settings')).toEqual([
    '20 pages', '2 at once (6 set)', '30 minutes', 'crawl-delay ignored', 'sitemap pages not audited', 'mobile parity', 'phone layout',
    'Core, Links', 'staging', 'not saved', '60 s timeout',
  ]);
  click(row('More settings')!);
  expect(changed('Crawl')).toEqual(['20 pages', '2 at once (6 set)', '30 minutes', 'crawl-delay ignored', 'sitemap pages not audited']);
  expect(changed('Extra browser tests')).toEqual(['mobile parity', 'phone layout']);
  expect(changed('Categories')).toHaveLength(2);
  show({ hosts: ['docs.x.test'], excludeHosts: ['old.x.test'], maxPagesPerHost: 5 });
  click(row('More settings')!);
  expect(changed('Crawl')).toEqual(['1 more host', '1 left out', '5 a host']);
  expect(row('Extra browser tests')).toBeNull();
});

it('has no row for extra browser tests where there is none to choose', () => {
  const desktop = { ...DEFAULT_CAPABILITIES, mobileParity: false, simulateInteraction: false };
  show({ measureCwv: true, crawl: false }, undefined, desktop);
  click(row('More settings')!);
  expect(row('Extra browser tests')).toBeNull();
  show({ measureCwv: true }, undefined, desktop);
  open('Extra browser tests');
  expect(input('Phone layout on every page').checked).toBe(false);
  expect(labelled('Mobile parity')).toBeUndefined();
});

it('opens a row whose line cannot say what is in it', () => {
  show({ categories: ['core', 'links', 'perf', 'images'] });
  expect(row('Categories')!.getAttribute('aria-expanded')).toBe('true');
  show({ hosts: ['https://docs.x.test/'] });
  expect(row('Crawl')!.getAttribute('aria-expanded')).toBe('true');
  expect(document.body.textContent).toContain('must be a hostname');
  // Shut away and sent off: it opens again, at the field, and nothing runs
  click(row('More settings')!);
  submit();
  expect(onRun).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(input('Also crawl these hosts'));
  expect(input('Also crawl these hosts').getAttribute('aria-invalid')).toBe('true');
});

it('offers more pages when the page limit stopped a crawl', () => {
  const stopped = (limit: number) =>
    ({ run: { crawl: true, maxPages: limit, measureCwv: true, categories: ['core'] }, coverage: { pageLimit: { limit, notCrawled: 5 } } }) as unknown as AuditResult;
  const more = crawlMore('https://x.test/', stopped(10), 'a1')!;
  expect(more.text).toBe('Crawl up to 1,000 pages');
  expect(rerunOptions(new URL(more.href!, 'https://y').searchParams)).toMatchObject({ crawl: true, maxPages: 1000, measureCwv: true, categories: ['core'] });
  // The form's own most: the command line goes further
  expect(crawlMore('https://x.test/', stopped(1000))).toEqual({ text: 'To crawl more, use the command line: seomator audit --crawl -m takes up to 10,000 pages.' });
  expect(crawlMore('https://x.test/', stopped(10_000))).toBeNull();
  expect(crawlMore('https://x.test/', { run: { crawl: true, maxPages: 10 } } as unknown as AuditResult)).toBeNull();
});
