// @vitest-environment jsdom
/** What a reader sees first of two crawls: the biggest change, and one sentence when there is none */
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import { store } from './test-site.js';
import { $, close, open, settle, text, until, useApp } from './test-app.js';

const SITE = 'https://shop.test/';
const PATHS = ['', 'a', 'b', 'c', 'd', 'e'];
const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);
afterEach(close);

/** The first pages have the issue, the others pass */
const at = (failing: number) => PATHS.map((path, i) => ({ pageUrl: SITE + path, status: i < failing ? ('fail' as const) : ('pass' as const) }));
const save = (day: number, title: number, h1: number) => store(db, { site: SITE, day, pages: PATHS.map((path): [string] => [SITE + path]), rules: { core: { 'core-title-present': at(title), 'core-h1-present': at(h1) } } });
let changed: string;
let still: string;
beforeAll(() => {
  save(3, 0, 6);
  // One page more with a title issue, and five fewer without an H1
  changed = save(5, 1, 1);
  still = save(7, 1, 1);
});

it('puts the issue that moved most first on Compare, resolved or new', async () => {
  await open(`/compare/${changed}`);
  await until(() => document.querySelectorAll('.moved > li').length === 2);
  expect([...document.querySelectorAll('.moved > li')].map((one) => [...one.querySelectorAll('.chart-side .figure')].map((side) => side.textContent!.replace(/\D/g, '')))).toEqual([['5', '0'], ['0', '1']]);
});

it('says in one line of the report that nothing moved, and leads to Compare', async () => {
  await open(`/audits/${still}`);
  await until(() => text('[aria-label="Score"]')?.includes('No page'));
  await settle();
  expect(text('[aria-label="Score"]')).toContain('No page changed');
  expect(text('[aria-label="Score"]')).not.toContain('with a new issue');
  expect($('[aria-label="Score"] a[href*="/compare/"]')).not.toBeNull();
});
