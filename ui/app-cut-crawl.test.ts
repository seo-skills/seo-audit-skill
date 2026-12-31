// @vitest-environment jsdom
/** A crawl cut short after its first page is a crawl on every screen, and says it was cut; "one page" is said of an audit that was asked for one */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { saveAuditToDatabase } from '../src/storage/save-audit.js';
import { makeAuditResult, tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import type { AuditResult, AuditRunOptions } from '../src/types.js';
import { forgetEntries } from './lib/entry-store.js';
import { $, close, open, text, until, useApp } from './test-app.js';

const SITE = 'https://shop.test/';
const RULE = 'core-title-present';
const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);

function audited(day: number, pages: number, crawl: boolean, more: Partial<AuditResult> = {}): string {
  const run = { crawl, maxPages: 300, concurrency: 3, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 30_000 } as AuditRunOptions;
  const outcomes = Array.from({ length: pages }, (_, i) => ({ pageUrl: `${SITE}${i || ''}`, status: 'fail' as const }));
  const { auditId } = saveAuditToDatabase({ ...makeAuditResult(SITE, { core: { [RULE]: outcomes, 'core-h1-present': outcomes, 'core-description-present': outcomes } }, 70 + day), ...more }, { db, run });
  db.getDb().prepare('UPDATE audits SET started_at = ? WHERE audit_id = ?').run(`2026-12-0${day}T10:00:00.000Z`, auditId);
  return auditId;
}

let cut: string;
let single: string;
beforeAll(() => {
  audited(1, 20, true);
  audited(2, 1, false);
  cut = audited(3, 1, true, { extras: { crawl: { stoppedByMemory: true } } } as Partial<AuditResult>);
  single = audited(4, 1, false);
});
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
});
afterEach(close);

const ONE_PAGE = /one[- ]page|this page is missing/i;

it('the report', async () => {
  await open(`/audits/${cut}`);
  await until(() => $('[data-moved]') && text('#fix-queue')?.includes('points'));
  const said = text('#screen')!;
  expect(said).toContain('Score, last 2 crawls');
  expect(said).toContain('Stopped near the memory limit.');
  expect(said.indexOf('Stopped near')).toBeLessThan(said.indexOf('/100'));
  expect(said).toMatch(/this site is missing/);
  expect(said).not.toMatch(ONE_PAGE);
  await open(`/audits/${single}`);
  await until(() => $('[data-moved]') && text('#fix-queue')?.includes('points'));
  expect(text('#screen')).toContain('Score, last 2 audits of one page');
  expect(text('#screen')).toMatch(/this page is missing/);
});

it('an issue', async () => {
  await open(`/audits/${cut}/issues/${RULE}`);
  await until(() => text('.issue-figures')?.includes('Pages with it'));
  await open(`/audits/${single}/issues/${RULE}`);
  await until(() => $('.issue-figures'));
  expect(text('.issue-figures')).not.toContain('Pages with it');
});

it.each(['', '/pages', `/issues/${RULE}`])('the menu beside %s', async (path) => {
  const has = async (id: string) => {
    await open(`/audits/${id}${path}`);
    await until(() => $('h1') && document.querySelector(`a[href="/audits/${id}/pages"]`));
    return document.querySelector(`a[href="/audits/${id}/folders"]`) !== null;
  };
  expect([await has(cut), await has(single)]).toEqual([true, false]);
});

it('History and its trend', async () => {
  await open('/?domain=shop.test');
  const row = (id: string) => $(`tr:has(a[href="/audits/${id}"])`);
  await until(() => row(cut) && row(single));
  expect(row(cut)!.textContent).not.toContain('One page');
  expect(row(single)!.textContent).toContain('One page');
  // Two crawls on one line, two audits of one page on the other
  const spoken = await until(() => $('[aria-label*="(one page)"]'));
  expect(spoken.getAttribute('aria-label')!.match(/\(one page\)/g)).toHaveLength(2);
});

it('Compare', async () => {
  await open(`/compare/${cut}`);
  await until(() => $('.compare-delta'));
  expect(text('#screen')).toContain('two crawls, 20 and 1 page,');
  expect(document.querySelector(`a[href="/audits/${cut}/folders"]`)).not.toBeNull();
  await open(`/compare/${single}`);
  await until(() => $('.compare-delta'));
  expect(text('#screen')).toContain('two audits of one page');
});
