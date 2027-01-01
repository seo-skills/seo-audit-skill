/** One stored crawl with a large WebP on every page and a BMP on none: what each screen, and `get_findings`, says to do about it */
import { afterAll, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import '../../src/rules/loader.js';
import { getAuditDetail } from '../../src/dashboard/queries.js';
import type { RuleSummary } from '../../electron/shared/ipc-types.js';
import { storedFindings } from '../../src/mcp/stored-findings.js';
import { makeAuditResult, tempDatabase } from '../../src/storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../../src/storage/save-audit.js';
import { fixFirst } from '../../src/reporters/fix-first.js';
import { renderLlmReport } from '../../src/reporters/llm-reporter.js';
import { renderMarkdownReport } from '../../src/reporters/markdown-reporter.js';
import { RuleCard } from '../components/RuleCard.js';
import { drawSection } from '../components/page-panel/test-panel.js';
import type { AuditResult } from '../../src/types.js';
import { fixOf } from './fixes.js';

const SITE = 'https://shop.test/';
const RULE = 'perf-image-encoding';
const OWN = 'Compress the images transferred at over 100KB';
const { db, cleanup } = tempDatabase();
afterAll(cleanup);

/** @param legacy - Pages, of three, that fail for a BMP */
function crawl(legacy: number): string {
  const urls = ['', 'a', 'b'].map((path) => SITE + path);
  const result = makeAuditResult(SITE, { perf: { [RULE]: urls.map((pageUrl, i) => ({ pageUrl, status: i < legacy ? ('fail' as const) : ('warn' as const) })) } });
  for (const one of result.categoryResults[0]!.results) one.details = { ...one.details, legacyCount: one.status === 'fail' ? 1 : 0, oversizedCount: one.status === 'fail' ? 0 : 1 };
  return saveAuditToDatabase(result, { db }).auditId;
}
const summary = (id: string) => {
  const detail = getAuditDetail(db, id)!;
  const rule = detail.result.categoryResults.flatMap((category) => category.results).find((one) => one.ruleId === RULE) as RuleSummary;
  return { detail, rule, meta: detail.ruleMetadata[RULE]! };
};

it('says what to do about the kind of finding, on every screen', () => {
  const id = crawl(0);
  const { detail, rule, meta } = summary(id);
  expect(fixOf('perf', rule, meta)!.headline).toBe(OWN);
  expect(fixFirst(detail.result as AuditResult).fixes.map(({ fix }) => fix)).toEqual([expect.stringContaining(OWN)]);
  const html = [
    renderToStaticMarkup(createElement(MemoryRouter, null, createElement(RuleCard, { rule, metadata: meta }))),
    drawSection(db, id, `${SITE}a`, 'overview'),
    drawSection(db, id, `${SITE}a`, 'issues', `&check=${RULE}`),
  ];
  for (const one of html) {
    expect(one).toContain(OWN);
    expect(one).not.toContain('Replace BMP/TIFF');
  }
  for (const query of [{}, { url: `${SITE}a` }]) expect(storedFindings(db, detail, query)!.findings.map(({ fix }) => fix)).toEqual([expect.stringContaining(OWN)]);
});

it('speaks of every kind where pages of the crawl differ, and of its own on each page', () => {
  const id = crawl(1);
  const { detail, rule, meta } = summary(id);
  expect(fixOf('perf', rule, meta)!.headline).toContain('Replace BMP/TIFF');
  expect(storedFindings(db, detail, {})!.findings[0]!.fix).toContain('Replace BMP/TIFF');
  for (const report of [renderMarkdownReport(detail.result), renderLlmReport(detail.result)]) expect(report).not.toContain(OWN);
  expect(storedFindings(db, detail, { url: `${SITE}a` })!.findings[0]!.fix).toContain(OWN);
  expect(fixFirst(detail.result as AuditResult).fixes[0]!.fix).toContain('Replace BMP/TIFF');
  expect(drawSection(db, id, SITE, 'overview')).toContain('Replace BMP/TIFF');
  expect(drawSection(db, id, `${SITE}a`, 'overview')).toContain(OWN);
});
