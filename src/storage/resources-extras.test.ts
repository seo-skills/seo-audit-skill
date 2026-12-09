import { describe, it, expect, afterEach } from 'vitest';
import '../rules/loader.js';
import { tempDatabase } from './audits-db/test-fixtures.js';
import { saveAuditToDatabase, MAX_EXTRAS_SECTION_BYTES } from './save-audit.js';
import { getAuditDetail } from '../dashboard/queries.js';
import { summarizeResources, RESOURCE_SUMMARY_BUDGET_BYTES, type ResourcePage, type StoredResources } from '../site/resources.js';
import { renderLlmReport } from '../reporters/llm-reporter.js';
import type { AssetInfo, AuditResult, ResourceLedger } from '../types.js';

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

function open() {
  const temp = tempDatabase();
  cleanups.push(temp.cleanup);
  return temp;
}

function ledger(): ResourceLedger {
  return {
    totals: { requests: 40, transferBytes: 2_000_000, decodedBytes: 5_000_000 },
    byType: { script: { requests: 20, transferBytes: 1_000_000, decodedBytes: 3_000_000 } },
    failedRequests: 2,
    origins: ['https://example.com'],
    rows: 40,
    droppedRows: 0,
  };
}

/**
 * A file nearly every resource rule would report: redirected twice, over
 * 2 MB, uncompressed, private (which also opts it out of the cache-lifetime
 * check), and HTTP/1.1 (when its origin serves the page six such files)
 */
function flaggedFile(url: string): AssetInfo {
  return {
    url,
    resourceType: 'script',
    statusCode: 200,
    headers: { 'cache-control': 'private' },
    redirectChain: [
      { url: url.replace('https:', 'http:'), statusCode: 301 },
      { url: url.replace('https://', 'https://www.'), statusCode: 301 },
    ],
    redirectLoop: false,
    transferBytes: 3_000_000,
    decodedBytes: 3_000_000,
    protocol: 'http/1.1',
  };
}

function auditWith(resources: StoredResources | undefined): AuditResult {
  return {
    url: 'https://example.com/',
    overallScore: 70,
    timestamp: '2026-12-08T00:00:00.000Z',
    crawledPages: 10_000,
    categoryResults: [],
    ...(resources && { extras: { resources } }),
  };
}

describe('the stored resource summary', () => {
  it('stores a 10,000-page crawl with every file flagged under the section cap, and reports its drops', () => {
    const pages: ResourcePage[] = Array.from({ length: 10_000 }, (_, i) => ({
      url: `https://example.com/products/item-${i}?variant=${i * 7}`,
      ledger: ledger(),
      // Every page has files of its own, so nothing is shared between pages
      assets: Array.from({ length: 20 }, (_, j) => flaggedFile(`https://example.com/assets/page-${i}/chunk-${j}.js`)),
    }));
    const summary = summarizeResources(pages)!;

    const bytes = Buffer.byteLength(JSON.stringify(summary));
    expect(bytes).toBeLessThanOrEqual(RESOURCE_SUMMARY_BUDGET_BYTES);
    expect(summary.totals.requests).toBe(400_000);
    expect(summary.pages).toBe(10_000);
    expect(summary.pageTotals.length + summary.dropped.pageTotals).toBe(10_000);
    expect(summary.dropped.pageTotals).toBeGreaterThan(0);
    expect(summary.flagged.length + summary.dropped.flagged).toBe(200_000);
    expect(summary.dropped.flagged).toBeGreaterThan(0);

    const { db } = open();
    const saved = saveAuditToDatabase(auditWith(summary), { db });
    const stored = getAuditDetail(db, saved.auditId)!.result.extras!['resources'] as StoredResources;
    // Read back whole: not replaced by the over-cap marker
    expect(stored).not.toHaveProperty('truncated');
    expect(Buffer.byteLength(JSON.stringify(stored))).toBeLessThan(MAX_EXTRAS_SECTION_BYTES);
    expect(stored.dropped).toEqual(summary.dropped);
    expect(stored.totals).toEqual(summary.totals);
  }, 60_000);

  it('saves and reads back a single page summary, and the LLM report shows it', () => {
    const file = flaggedFile('https://example.com/app.js');
    const others = Array.from({ length: 5 }, (_, i) => flaggedFile(`https://example.com/chunk-${i}.js`));
    const summary = summarizeResources([{ url: 'https://example.com/', ledger: ledger(), assets: [file, ...others] }])!;
    const { db } = open();
    const saved = saveAuditToDatabase(auditWith(summary), { db });
    const detail = getAuditDetail(db, saved.auditId)!;
    expect(detail.result.extras!['resources']).toEqual(summary);

    const report = renderLlmReport(detail.result);
    expect(report).toContain('<resources pages="1" requests="40" transfer-kib="1953" decoded-kib="4883" failed="2">');
    expect(report).toContain('<by-type>script 977 KiB in 20</by-type>');
    expect(report).toMatch(/<flagged-files count="6">.*https:\/\/example\.com\/app\.js \[redirected, over-2mb, uncompressed, private-cache, http1\]/s);
  });

  it('an audit without a render stores no summary', () => {
    const { db } = open();
    const saved = saveAuditToDatabase(auditWith(undefined), { db });
    expect(getAuditDetail(db, saved.auditId)!.result.extras?.['resources']).toBeUndefined();
  });
});
