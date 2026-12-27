// @vitest-environment jsdom
/** What the report page and the keyboard do around an audit: said once, and reachable without a mouse */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { saveAuditToDatabase } from '../src/storage/save-audit.js';
import { makeAuditResult, simpleSpec, tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import { $, click, close, control, open, press, settle, text, until, useApp } from './test-app.js';

const SITE = 'https://shop.test/';
const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);
afterEach(close);
beforeEach(() => localStorage.clear());

const save = (scoringVersion: number) => {
  const run = { crawl: false, maxPages: 1, concurrency: 1, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 1000, scoringVersion };
  return saveAuditToDatabase(makeAuditResult(SITE, simpleSpec(SITE, 'fail'), 60), { db, run }).auditId;
};
let first: string;
let moved: string;
let same: string;
beforeAll(() => {
  first = save(8);
  moved = save(11);
  same = save(11);
});

const news = () => $('#new-scoring-model');

it('tells of a new scoring model where the score is read, until it is put away', async () => {
  await open(`/audits/${moved}`);
  await until(news);
  expect(news()!.parentElement!.textContent).toContain('scored by model 8, this one by model 11');
  await click(control('Got it')!);
  expect(news()).toBeNull();
  await open(`/audits/${moved}`);
  await until(() => $('#fix-queue'));
  await settle();
  expect(news()).toBeNull();
});

it('has nothing to tell of the first audit, or of one scored as the audit before it', async () => {
  for (const id of [first, same]) {
    await open(`/audits/${id}`);
    await until(() => $('#fix-queue'));
    await settle();
    expect(news()).toBeNull();
  }
});

it('leads to each section the report has, with the focus', async () => {
  await open(`/audits/${same}`);
  const nav = await until(() => $('nav[aria-label="Sections of this report"]'));
  await until(() => nav.querySelector('a'));
  expect([...nav.querySelectorAll('a')].map((link) => link.textContent)).toContain('All checks');
  expect(nav.textContent).not.toContain('Custom checks');
  await click(control('All checks', nav)!);
  expect(document.activeElement!.id).toBe('all-checks');
});

it('puts the cursor in the address on /, and leaves the key alone in a field', async () => {
  await open(`/audits/${same}`);
  const find = await until(() => $<HTMLInputElement>('#main input[type=search]'));
  find.focus();
  await press('/');
  await settle();
  expect(window.location.pathname).toBe(`/audits/${same}`);
  find.blur();
  await press('/');
  await until(() => document.activeElement?.id === 'audit-url');
  expect(text('h1')).toBe('Run an audit');
});
