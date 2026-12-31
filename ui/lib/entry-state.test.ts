/** What a screen looked like is kept per step of the history, and only that. */
import { beforeEach, describe, expect, it } from 'vitest';
import { entryName, forgetEntries, readEntry, writeEntry } from './entry-store.js';
import { pageTitle } from './page-title.js';
import { findMatches } from './find-text.js';
import { runProgress, isThisRun } from './run-progress.js';
import { themeOf } from '../hooks/useTheme.js';
import { typeAhead } from '../components/Menu.js';
import type { RunState } from '../../electron/shared/ipc-types.js';

describe('the record of a history entry', () => {
  beforeEach(forgetEntries);

  it('adds to what is known of an entry and keeps entries apart', () => {
    writeEntry(entryName('a', '/x'), { scroll: 900 });
    writeEntry(entryName('a', '/x'), { focus: '#row' });
    expect(readEntry('a /x')).toEqual({ scroll: 900, focus: '#row' });
    expect(readEntry(entryName('default', '/y'))).toEqual({});
  });

  it('forgets the oldest first', () => {
    for (let i = 0; i < 80; i++) writeEntry(`k${i} /`, { scroll: i });
    expect(readEntry('k0 /')).toEqual({});
    expect(readEntry('k79 /')).toEqual({ scroll: 79 });
  });
});

describe('titles', () => {
  it('names the screen, and a page by its own address', () => {
    expect(pageTitle('/', '', 'Recent audits')).toBe('Recent audits · SEOmator');
    expect(pageTitle('/audits/1', '', null)).toBe('SEOmator');
    const at = '?q=a&page=https%3A%2F%2Fx.test%2Fpricing';
    const titles = [pageTitle('/audits/1/pages', at, 'h'), pageTitle('/audits/1/pages', `${at}&section=source`, 'h'), pageTitle('/audits/1/pages', `${at}&section=links-in`, 'h'), pageTitle('/compare/1/2', at, 'h')];
    expect(new Set(titles).size).toBe(4);
    for (const title of titles) expect(title).toMatch(/^\/pricing · /);
  });
});

describe('how far a run is', () => {
  const run = (over: Partial<RunState>) =>
    ({ status: 'running', phase: 'auditing', crawl: null, pages: { completed: 0, total: 0, currentUrl: null }, categories: [], args: { crawl: true, categories: [] }, ...over }) as unknown as RunState;

  it('measures a crawl against the pages it found, and against its limit only when it found more than that', () => {
    const at = (crawled: number, discovered: number) =>
      runProgress(run({ phase: 'crawling', crawl: { crawled, discovered, total: discovered, maxPages: 450, currentUrl: '', done: false } }));
    expect(at(23, 163)).toMatchObject({ short: '23 of 163 found', sentence: '23 pages read · 163 found · limit 450', value: 23, total: 163 });
    expect(at(23, 450)).toMatchObject({ short: '23 of 450 found', total: 450 });
    expect(at(23, 900)).toMatchObject({ short: '23 of 450 (limit)', sentence: '23 pages read · 900 found · limit 450', value: 23, total: 450 });
    expect(at(0, 1)).toMatchObject({ short: '0 of 1 found', value: 0, total: 1 });
  });

  it('counts pages scored, or the categories of one page', () => {
    expect(runProgress(run({ pages: { completed: 29, total: 290, currentUrl: null } })).sentence).toBe('29 of 290 pages scored');
    expect(runProgress(run({ args: { crawl: false, categories: ['core', 'links'] } as unknown as RunState['args'] })).short).toBe('0 / 2');
  });

  it('does not fall back to zero between reading the pages and scoring them', () => {
    const crawl = { crawled: 60, total: 60, discovered: 60, maxPages: 60, currentUrl: '', done: true };
    expect(runProgress(run({ crawl, pages: { completed: 0, total: 60, currentUrl: null } })).short).toBe('60 read');
    expect(runProgress(run({ crawl, pages: { completed: 3, total: 60, currentUrl: null } })).short).toBe('3 / 60');
  });

  it('knows its own audit only while it runs', () => {
    expect(isThisRun({ status: 'running', storedAs: 'a' }, 'a')).toBe(true);
    expect(isThisRun({ status: 'complete', storedAs: 'a' }, 'a')).toBe(false);
    expect(isThisRun({ status: 'running' }, 'a')).toBe(false);
  });
});

it('the theme is the system’s until one is picked', () => {
  expect([themeOf(null, true), themeOf(null, false), themeOf('light', true), themeOf('dark', false)]).toEqual(['dark', 'light', 'light', 'dark']);
});

it('typing in a menu goes to the next item that starts so', () => {
  const sites = ['All sites', 'alpha.test', 'beta.test', 'best.test'];
  expect(typeAhead(sites, 'b', 0)).toBe(2);
  expect(typeAhead(sites, 'b', 2)).toBe(3);
  expect(typeAhead(sites, 'bes', 2)).toBe(3);
  expect(typeAhead(sites, 'a', 3)).toBe(0);
  expect(typeAhead(sites, 'z', 0)).toBe(-1);
});

describe('Find', () => {
  it('finds a text across the elements of one block, and not across two blocks', () => {
    const pieces = [{ text: 'Missing ', block: 1 }, { text: 'Title', block: 1 }, { text: ' tag', block: 2 }];
    expect(findMatches(pieces, 'missing title')).toEqual([{ from: { piece: 0, at: 0 }, to: { piece: 1, at: 5 } }]);
    expect(findMatches(pieces, 'title tag')).toEqual([]);
    expect(findMatches(pieces, ' ')).toEqual([]);
  });

  it('is in its place after a letter whose lower case is longer', () => {
    expect(findMatches([{ text: 'İçerik ürün', block: 1 }], 'ÜRÜN')).toEqual([{ from: { piece: 0, at: 7 }, to: { piece: 0, at: 11 } }]);
  });
});
