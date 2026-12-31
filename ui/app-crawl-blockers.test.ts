// @vitest-environment jsdom
/** What blocks crawling or indexing stands over the fix queue, in the words of the reports, and only when there is something */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import '../src/rules/loader.js';
import { BLOCKERS_NOTE, crawlBlockers } from '../src/reporters/crawl-blockers.js';
import { renderHtmlReport } from '../src/reporters/html-reporter.js';
import { renderLlmReport } from '../src/reporters/llm-reporter.js';
import { fail, pass } from '../src/rules/define-rule.js';
import { buildCategoryResult } from '../src/scoring/scoring.js';
import { indexabilityCaps } from '../src/scoring/score-caps.js';
import { saveAuditToDatabase } from '../src/storage/save-audit.js';
import { tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import type { AuditResult, AuditRunOptions } from '../src/types.js';
import { forgetEntries } from './lib/entry-store.js';
import { $, close, open, text, until, useApp } from './test-app.js';

const SITE = 'https://shop.test/';
const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);

const report = (statusCode: number, noindex = false): AuditResult => ({
  url: SITE,
  overallScore: 60,
  categoryResults: [
    buildCategoryResult('core', [{ ...fail('core-title-present', 'No title', { pageUrl: SITE }), weight: 1 }]),
    buildCategoryResult('technical', [
      { ...(statusCode === 200 ? pass : fail)('technical-robots-txt-exists', `robots.txt returned HTTP ${statusCode} <b>`, { pageUrl: SITE, statusCode }), weight: 1 },
    ]),
  ],
  ...(noindex && { scoreCap: { uncappedScore: 90, caps: indexabilityCaps({ noindex: true, robotsDisallowed: false, hasTitle: true, mainContentWords: 100 }) } }),
  timestamp: '2026-12-01T10:00:00.000Z',
  crawledPages: 1,
});
const save = (result: AuditResult) => saveAuditToDatabase(result, { db, run: { crawl: false, maxPages: 1, concurrency: 1, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 1000 } as AuditRunOptions }).auditId;

let blocked: string;
let clean: string;
beforeAll(() => {
  clean = save(report(200));
  blocked = save(report(500, true));
});
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
});
afterEach(close);

it('the report names each with what it does and its fix, over the queue', async () => {
  await open(`/audits/${blocked}`);
  await until(() => $('#fix-queue'));
  const box = $('#crawl-blockers')!;
  const said = box.textContent!;
  expect(said).toContain(BLOCKERS_NOTE);
  const blockers = crawlBlockers(report(500, true));
  expect(blockers.map(({ id }) => id)).toEqual(['noindex', 'robots-txt-error']);
  expect(box.querySelectorAll('li')).toHaveLength(2);
  const llm = renderLlmReport(report(500, true));
  for (const { message, effect, fix } of blockers) {
    for (const words of [message, effect, fix]) expect(said).toContain(words);
    expect(llm).toContain(effect);
  }
  expect(llm).toContain(BLOCKERS_NOTE);
  expect(box.compareDocumentPosition($('#fix-queue')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // The noindex check has no result of its own here, so there is no issue to open
  expect([...box.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual([`/audits/${blocked}/issues/technical-robots-txt-exists`]);
});

it('says nothing of a site nothing stands in the way of', async () => {
  await open(`/audits/${clean}`);
  await until(() => $('#fix-queue'));
  expect($('#crawl-blockers')).toBeNull();
  expect(text('#screen')).not.toContain('stand in the way');
  expect(renderHtmlReport(report(200))).not.toContain('id="crawl-blockers"');
});

it('the HTML report has the same, linked from its contents and escaped', () => {
  const html = renderHtmlReport(report(500, true));
  expect(html).toContain('href="#crawl-blockers"');
  const box = html.slice(html.indexOf('id="crawl-blockers"'), html.indexOf('id="fixes"'));
  expect(box).toContain(BLOCKERS_NOTE);
  expect(box.match(/<li>/g)).toHaveLength(2);
  expect(box).toContain('HTTP 500 &lt;b&gt;');
  for (const { effect, fix } of crawlBlockers(report(500, true))) expect(box).toContain(`${effect}. ${fix}.`);
});
