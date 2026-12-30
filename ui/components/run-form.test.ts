// @vitest-environment jsdom
/** What the New audit form starts with, remembers, says and sends */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CAPABILITIES, RUN_LIMITS, normalizeRunArgs, type AuditRunArgs } from '../../src/dashboard/audit-session.js';
import { DEFAULTS, MOST_PAGES, MOST_TIME, renderCost, wholeSitePlan, type RunFormOptions } from '../lib/run-options.js';
import { crawlMore, rerunHref, rerunOptions } from '../lib/audit-state.js';
import type { AuditResult } from '../../src/types.js';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuditRunner } from './AuditRunner.js';
import { ProjectInUse } from './ProjectSettings.js';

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
  document.body.innerHTML = '<div id="toolbar-actions"></div><div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  const props = { isRunning: false, capabilities: capabilities as never, categories: null, project: null, onProjectChange: () => {}, initialUrl, onRun, onCancel: () => {} };
  act(() => root!.render(createElement(AuditRunner, { ...props, ...(initialOptions && { initialOptions }) })));
}
const labelled = (name: string) => [...document.querySelectorAll('label')].find((label) => label.textContent!.startsWith(name))!;
const input = (name: string) => labelled(name).querySelector('input')!;
const click = (element: HTMLElement) => act(() => element.click());
const more = () => document.querySelector('section[aria-label="More settings"] h2 button') as HTMLButtonElement;
const isOpen = () => more().getAttribute('aria-expanded') === 'true';
/** The titled parts of the open row */
const groups = () => [...document.querySelectorAll('section h3')].map((title) => title.firstChild!.textContent);
/** What the row says was changed */
const changed = () => [...more().querySelectorAll('strong')].map((one) => one.textContent);
const type = (field: HTMLInputElement, text: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
const command = () => {
  const button = document.querySelector<HTMLButtonElement>('#toolbar-actions button')!;
  if (button.getAttribute('aria-expanded') === 'false') click(button);
  return document.querySelector('pre')!.textContent!.replace(/\s+/g, ' ').trim();
};
const submit = () => act(() => document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
const stored = () => JSON.parse(localStorage.getItem(KEY)!) as Record<string, unknown>;

it('starts with the whole site, up to 10,000 pages, which the session takes', () => {
  show();
  const group = document.querySelector('[role=radiogroup]')!;
  expect(group.getAttribute('aria-label')).toBe('What to audit');
  expect(group.querySelectorAll('input[type=radio][name=audit-scope]')).toHaveLength(2);
  expect(input('Whole site').checked).toBe(true);
  expect(labelled('Whole site').textContent).toBe('Whole site, up to 10,000 pages, from links and the sitemap');
  expect(command()).toBe('seomator audit https://x.test/ --crawl -m 10000 --max-duration 21600');
  submit();
  const [url, options] = onRun.mock.calls[0]!;
  expect(normalizeRunArgs({ url, ...options }, DEFAULT_CAPABILITIES)).toMatchObject({ crawl: true, maxPages: 10_000, maxDuration: 21_600 });
  expect([MOST_PAGES, MOST_TIME]).toEqual([RUN_LIMITS.maxPages.max, RUN_LIMITS.maxDuration.max]);
  // What a request that names no limit gets has not moved
  expect(normalizeRunArgs({ url }, DEFAULT_CAPABILITIES)).toMatchObject({ crawl: false, maxPages: 10 });
});

it('audits one page when asked to, and has no crawl settings then', () => {
  show();
  click(input('This page only'));
  click(more());
  expect(groups()).toEqual(['Categories', 'Other']);
  expect(document.body.textContent).not.toContain('Include subdomains');
  expect(command()).toBe('seomator audit https://x.test/');
  submit();
  expect(onRun.mock.calls[0]![1]).toMatchObject({ crawl: false });
  expect(onRun.mock.calls[0]![1]).not.toHaveProperty('maxPages');
});

it('says beside the choice what the settings make of it', () => {
  show();
  click(more());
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
  expect(wholeSitePlan(DEFAULTS, 'https://x.test/blog/post')).toBe('up to 10,000 pages, starting at this page, from links and the sitemap');
});

it('says what a browser costs a crawl of this size', () => {
  expect(renderCost(DEFAULTS)).toBe('10,000 pages would take about 6.9 hours to 20.8 hours more. The crawl stops at its time limit, 6 hours.');
  expect(renderCost({ ...DEFAULTS, maxPages: 50 })).toBe('50 pages would take about 2 minutes to 6 minutes more.');
  // Six at once only when the pages are on other hosts too
  expect(renderCost({ ...DEFAULTS, concurrency: 6, includeSubdomains: true })).toContain('about 2.3 hours to 20.8 hours more');
  show({ measureCwv: true, crawl: false });
  expect(document.body.textContent).not.toContain('would take about');
});

describe('options remembered from before', () => {
  const old = { ...DEFAULTS, crawl: false, maxPages: 10, staging: true, timeout: 45 };

  it('reads the old defaults as never chosen, once, and keeps the rest', () => {
    localStorage.setItem(KEY, JSON.stringify(old));
    show();
    expect(input('Whole site').checked).toBe(true);
    expect(command()).toBe('seomator audit https://x.test/ --crawl -m 10000 --max-duration 21600 --staging --timeout 45000');
    // Chosen now, it holds
    click(input('This page only'));
    expect(stored()).toMatchObject({ crawl: false, staging: true, timeout: 45, version: 3 });
    show();
    expect(input('This page only').checked).toBe(true);
    expect(command()).toBe('seomator audit https://x.test/ --staging --timeout 45000');
  });

  it('keeps a page limit somebody set, and a 10 set after the change', () => {
    localStorage.setItem(KEY, JSON.stringify({ ...old, maxPages: 50 }));
    show();
    expect(command()).toContain('--crawl -m 50 ');
    click(more());
    type(input('Pages, at most'), '10');
    show();
    expect(command()).toContain('--crawl -m 10 ');
  });

  it('reads 1,000 pages, once the most, as the whole site', () => {
    localStorage.setItem(KEY, JSON.stringify({ ...old, crawl: true, maxPages: 1000, version: 2 }));
    show();
    expect(command()).toContain('-m 10000 ');
    click(more());
    type(input('Pages, at most'), '1000');
    show();
    expect(command()).toContain('-m 1000 ');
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
  expect(command()).toContain('-m 10000');
});

it('keeps the settings file and the command behind one button, and names a file in use in the form', () => {
  show();
  expect(document.querySelector('pre')).toBeNull();
  expect(document.querySelector('#toolbar-actions button')!.getAttribute('aria-label')).toBe('Project settings and command');
  expect(document.querySelector('#project-in-use')).toBeNull();
  const inUse = (project: object) => renderToStaticMarkup(createElement(ProjectInUse, { project: { file: null, settings: [], warnings: [], problem: null, ...project } as never }));
  expect(inUse({ file: '/work/seomator.toml', settings: ['crawler.exclude'] })).toMatch(/\/work\/seomator\.toml.*crawler\.exclude/);
  expect(inUse({ problem: 'line 3 is wrong' })).toMatch(/role="alert".*line 3 is wrong/);
  expect(inUse({})).toBe('');
});

it('has every other setting in one closed row, which names what was changed', () => {
  show();
  expect(isOpen()).toBe(false);
  expect(more().textContent).toBe('More settingsall at their defaults');
  expect(labelled('Core Web Vitals and the rendered page')).toBeUndefined();
  click(more());
  expect(groups()).toEqual(['Crawl', 'Categories', 'Other']);
  // Nothing in it has to be opened again
  expect(document.querySelectorAll('section [aria-expanded]')).toHaveLength(1);
  expect(labelled('Links')).toBeDefined();
  show({
    measureCwv: true, mobile: true, phoneLayout: true, maxPages: 20, concurrency: 6, maxDuration: 1800, ignoreCrawlDelay: true, crawlSitemapUrls: false,
    categories: ['core', 'links'], staging: true, timeout: 60, save: false,
  });
  expect(changed()).toEqual([
    '20 pages', '2 at once (6 set)', '30 minutes', 'crawl-delay ignored', 'sitemap pages not audited',
    'Core, Links', 'staging', 'not saved', '60 s timeout',
  ]);
  // The browser render is named at its own option, and the row does not call it a default
  show({ measureCwv: true, phoneLayout: true });
  expect(more().textContent).toBe('More settings');
  click(more());
  expect(labelled('Core Web Vitals and the rendered page').textContent).toContain('page (rendered in a browser)');
  click(input('Core Web Vitals and the rendered page'));
  expect(labelled('Core Web Vitals and the rendered page').textContent).not.toContain('(rendered');
  // Off until it is asked for, and named when it is
  show();
  expect(labelled('Include subdomains')).toBeUndefined();
  click(more());
  expect(input('Include subdomains').checked).toBe(false);
  click(input('Include subdomains'));
  expect(changed()).toEqual(['subdomains too']);
  localStorage.clear();
  show({ hosts: ['docs.x.test'], excludeHosts: ['old.x.test'], maxPagesPerHost: 5 });
  expect(changed()).toEqual(['1 more host', '1 left out', '5 a host']);
});

it('offers the extra browser tests under the render they need, and only those this host has', () => {
  show();
  click(more());
  expect(labelled('Mobile parity')).toBeUndefined();
  click(input('Core Web Vitals and the rendered page'));
  expect(input('Mobile parity').checked).toBe(false);
  const desktop = { ...DEFAULT_CAPABILITIES, mobileParity: false, simulateInteraction: false };
  show({ measureCwv: true }, undefined, desktop);
  click(more());
  expect(input('Phone layout on every page').checked).toBe(false);
  expect(labelled('Mobile parity')).toBeUndefined();
  expect(document.body.textContent).not.toContain('not in this app');
});

it('starts closed, and opens at a wrong host when the run is sent off', () => {
  show({ categories: ['core', 'links', 'perf', 'images'] });
  expect(isOpen()).toBe(false);
  expect(changed()).toEqual(['4 of 20 categories']);
  show({ hosts: ['https://docs.x.test/'] });
  expect(isOpen()).toBe(false);
  expect(changed()).toContain('a host to correct');
  click(more());
  expect(document.body.textContent).toContain('must be a hostname');
  // Shut away and sent off: it opens again, at the field, and nothing runs
  click(more());
  submit();
  expect(onRun).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(input('Also crawl these hosts'));
  expect(input('Also crawl these hosts').getAttribute('aria-invalid')).toBe('true');
});

it('offers more pages when the page limit stopped a crawl', () => {
  const stopped = (limit: number) =>
    ({ run: { crawl: true, maxPages: limit, measureCwv: true, categories: ['core'] }, coverage: { pageLimit: { limit, notCrawled: 5 } } }) as unknown as AuditResult;
  const more = crawlMore('https://x.test/', stopped(10), 'a1')!;
  expect(more.text).toBe('Crawl up to 10,000 pages');
  expect(rerunOptions(new URL(more.href, 'https://y').searchParams)).toMatchObject({ crawl: true, maxPages: 10_000, measureCwv: true, categories: ['core'] });
  // Nothing crawls more
  expect(crawlMore('https://x.test/', stopped(10_000))).toBeNull();
  expect(crawlMore('https://x.test/', { run: { crawl: true, maxPages: 10 } } as unknown as AuditResult)).toBeNull();
});
