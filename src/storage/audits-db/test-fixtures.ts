/**
 * Shared fixtures for the audits-database tests. Not a test file itself.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AuditsDatabase } from './index.js';
import { buildCategoryResult } from '../../scoring/scoring.js';
import type { AuditResult, FileSource, RuleResult, RuleStatus } from '../../types.js';
import type { PageLink } from '../../site/page-links.js';
import type { PageRecord } from '../../site/page-record.js';
import type { AuditFiles, StoredFile } from '../../site/file-records.js';
import { saveAuditToDatabase } from '../save-audit.js';

/** A database in a temporary folder of its own, which `cleanup()` removes */
export function tempDatabase(): { db: AuditsDatabase; file: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-audits-'));
  const file = path.join(dir, 'audits.db');
  const db = AuditsDatabase.open(file);
  return {
    db,
    file,
    cleanup: () => {
      try {
        db.close();
      } catch {
        // already closed by the test
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** One rule's outcome on one page */
export interface PageOutcome {
  pageUrl: string;
  status: RuleStatus;
  message?: string;
  /** 0 marks a not-measured reading */
  weight?: number;
  /** Reported, and not scored */
  advisory?: true;
  /** Why there is no reading */
  reason?: RuleResult['reason'];
  /** What the rule stored with it */
  details?: Record<string, unknown>;
}

/** Rules grouped by category id, each with its per-page outcomes */
export type RuleSpec = Record<string, Record<string, PageOutcome[]>>;

const SCORE: Record<RuleStatus, number> = { pass: 100, warn: 50, fail: 0, 'not-measured': 50 };

/**
 * Build a live `AuditResult` the way the auditor does: one `RuleResult` per
 * rule per page, categories scored with `buildCategoryResult`.
 */
export function makeAuditResult(url: string, spec: RuleSpec, overallScore = 80): AuditResult {
  const pages = new Set<string>();
  const categoryResults = Object.entries(spec).map(([categoryId, rules]) => {
    const results: RuleResult[] = [];
    for (const [ruleId, outcomes] of Object.entries(rules)) {
      for (const o of outcomes) {
        pages.add(o.pageUrl);
        results.push({
          ruleId,
          status: o.status,
          score: SCORE[o.status],
          message: o.message ?? `${ruleId} ${o.status} on ${o.pageUrl}`,
          details: { ...o.details, pageUrl: o.pageUrl },
          weight: o.weight ?? 1,
          ...(o.reason && { reason: o.reason }),
          ...(o.advisory && { advisory: true }),
        });
      }
    }
    return buildCategoryResult(categoryId, results);
  });
  return {
    url,
    overallScore,
    categoryResults,
    timestamp: new Date().toISOString(),
    crawledPages: pages.size,
  };
}

/** A small single-page audit with one rule in each of two categories */
export function simpleSpec(url: string, status: RuleStatus = 'pass'): RuleSpec {
  return {
    core: { 'core-title': [{ pageUrl: url, status }] },
    perf: { 'perf-ttfb': [{ pageUrl: url, status: 'pass' }] },
  };
}

/** A page that answered, with nothing on it */
export const page = (position: number, url: string): PageRecord => ({
  position, url, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null,
  contentType: 'text/html', depth: position, indexability: 'indexable', indexabilityReason: null, nofollow: false, title: url, description: null, h1: null,
  canonical: null, lang: 'en', pageKind: null, wordCount: 1, responseMs: 1, sizeBytes: 1, images: 0, inlinks: 0, outlinks: 0, externalLinks: 0, inSitemap: null,
  contentHash: null, mainHash: null, render: 'off', lcpMs: null, cls: null, inpMs: null, fcpMs: null, ttfbMs: null, tbtMs: null, domNodes: 1, metrics: {},
});

/** Store an audit of `site` and `site`a: the first links to the second, and both to `site`gone, which is broken */
export function saveLinkedAudit(db: AuditsDatabase, site: string): string {
  const link = (url: string, anchor: string): PageLink => ({ url, internal: true, type: 'link', anchor, nofollow: false, sponsored: false, ugc: false, navigation: false });
  const [second, gone] = [`${site}a`, `${site}gone`];
  const known = { internal: true, redirectsTo: null };
  return saveAuditToDatabase(makeAuditResult(site, simpleSpec(site)), {
    db,
    pages: [page(0, site), page(1, second)],
    links: {
      pages: new Map([[0, [link(second, 'Second'), link(gone, 'Gone')]], [1, [link(gone, 'Gone too')]]]),
      targets: [
        { ...known, url: second, page: 1, check: 'ok', status: 200, reason: null },
        { ...known, url: gone, page: null, check: 'broken', status: 404, reason: 'HTTP 404' },
      ],
    },
  }).auditId;
}

/**
 * Give a crawl's redirect rows what an audit stored before they existed has on
 * them: the links of the page each URL leads to, as if it were that page.
 */
export function asBeforeRedirectRows(db: AuditsDatabase, auditId: string): string {
  const raw = db.getDb();
  const rows = raw
    .prepare(
      `SELECT r.id AS id, p.id AS page FROM audit_pages r JOIN audit_pages p ON p.audit_id = r.audit_id AND p.url = r.final_url
       WHERE r.audit_id = (SELECT id FROM audits WHERE audit_id = ?) AND r.state = 'redirect'`
    )
    .all(auditId) as Array<{ id: number; page: number }>;
  for (const { id, page } of rows) {
    // The redirect comes last on a page
    raw.prepare('UPDATE audit_link_edges SET position = position + 10000 WHERE page_id = ?').run(id);
    raw.prepare('INSERT INTO audit_link_edges (page_id, position, link_id) SELECT ?, position, link_id FROM audit_link_edges WHERE page_id = ?').run(id, page);
    raw.prepare("UPDATE audit_pages SET state = 'audited', indexability = 'indexable', indexability_reason = NULL WHERE id = ?").run(id);
  }
  return auditId;
}

const SOURCES: Record<string, FileSource> = { 'gone.png': 'poster' };

/**
 * Files of `site`'s first four pages, by the positions they are used on: one of
 * everything a list of files can say.
 */
export function filesOf(site: string): AuditFiles {
  const cdn = 'https://cdn.other.test/lib.js';
  const none = { status: null, bytes: null, transferBytes: null, redirectsTo: null, redirects: null, redirectStatus: null, reason: null };
  const loaded = { check: 'ok' as const, status: 200, redirectsTo: null, redirects: 0, redirectStatus: null, reason: null };
  const list: Array<[on: number[], kind: 'image' | 'script' | 'style', file: StoredFile]> = [
    [[0, 1, 2, 3], 'script', { ...loaded, url: `${site}app.js`, format: 'js', bytes: 300_000, transferBytes: 90_000 }],
    [[0, 1, 2], 'style', { ...loaded, url: `${site}site.css`, format: 'css', bytes: 20_000, transferBytes: 20_000, redirectsTo: `${site}site.v2.css`, redirects: 1, redirectStatus: 301 }],
    [[0, 1], 'image', { ...none, url: `${site}gone.png`, format: 'png', check: 'broken', status: 404, redirects: 0, reason: 'HTTP 404' }],
    [[2], 'image', { ...loaded, url: `${site}big.jpg`, format: 'jpeg', bytes: 2_097_152, transferBytes: 2_097_152 }],
    [[3], 'image', { ...loaded, url: `${site}%C3%A7anta.svg`, format: 'svg', bytes: null, transferBytes: 700 }],
    [[1, 3], 'script', { ...none, url: cdn, format: 'js', check: 'unverified', status: 403, redirects: 0, reason: 'Answers bots with a 403' }],
    [[0], 'script', { ...none, url: `${site}private/hidden.js`, format: 'js', check: 'not-checked', reason: 'not asked: robots.txt disallows it' }],
  ];
  const pages = [0, 1, 2, 3].map((at) => [at, list.filter(([on]) => on.includes(at)).map(([, kind, { url }]) => ({ url, kind, source: SOURCES[url.replace(site, '')] ?? ({ image: 'img', script: 'script', style: 'link' } as const)[kind], own: url !== cdn }))] as const);
  return { pages: new Map(pages), files: list.map(([, , file]) => file), leftOut: 0 };
}

/** Store an audit of four pages and {@link filesOf} them */
export function saveFilesAudit(db: AuditsDatabase, site: string, files: AuditFiles | undefined = filesOf(site)): string {
  return saveAuditToDatabase(makeAuditResult(site, simpleSpec(site)), { db, pages: ['', 'a', 'b', 'c'].map((path, i) => page(i, site + path)), ...(files && { files }) }).auditId;
}
