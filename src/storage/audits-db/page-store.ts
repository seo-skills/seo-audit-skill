/**
 * Writing an audit's pages, and what its rules found on them.
 *
 * Its links go to `link-store.ts`, its files to `file-store.ts`. Four tables: `audit_pages` (one row per URL), `audit_rules` (one row per
 * rule, with the counts), `audit_findings` (one row per page a rule did not
 * pass on) and `audit_page_metrics` (the numbers rules read, pass or not). A crawl adds pages while it runs, a few per transaction, so the
 * rows on disk agree with each other whenever the process stops.
 */
import type Database from 'better-sqlite3';
import { ALL_ADDRESSES, type RuleResult, type RuleTally } from '../../types.js';
import type { PageCategory } from '../../audit/audit-recorder.js';
import type { PageRecord } from '../../site/page-record.js';
import type { PageLink } from '../../site/page-links.js';
import type { UsedFile } from '../../site/file-records.js';
import { FileStore } from './file-store.js';
import { LinkStore } from './link-store.js';
import { getRuleById, getRulesByCategory } from '../../rules/registry.js';
import { categories as categoryDefinitions } from '../../categories/index.js';
import { PAGE_METRICS } from '../../pages/page-metrics.js';
import { isNotMeasured } from '../../rules/define-rule.js';

/** A scored page waiting to be written */
export interface PageBatchEntry {
  page: PageRecord;
  categories: PageCategory[];
  /** The links it carries, on one of its visits only */
  links?: PageLink[] | undefined;
  /** The files it uses, on the same visit */
  files?: UsedFile[] | undefined;
}

/** `audit_pages` columns filled from a {@link PageRecord}, in table order */
const PAGE_COLUMNS: Array<[column: string, read: (page: PageRecord) => string | number | null]> = [
  ['url', (p) => p.url],
  ['final_url', (p) => p.finalUrl],
  ['state', (p) => p.state],
  ['status_code', (p) => p.statusCode || null],
  ['first_status', (p) => p.firstStatus || null],
  ['redirects', (p) => p.redirects],
  ['redirect_target', (p) => p.redirectTarget],
  ['error', (p) => p.error],
  ['content_type', (p) => p.contentType],
  ['depth', (p) => p.depth],
  ['indexability', (p) => p.indexability],
  ['indexability_reason', (p) => p.indexabilityReason],
  ['nofollow', (p) => (p.nofollow ? 1 : 0)],
  ['noindex', (p) => (typeof p.noindex === 'boolean' ? Number(p.noindex) : null)],
  ['title', (p) => p.title],
  ['description', (p) => p.description],
  ['h1', (p) => p.h1],
  ['canonical', (p) => p.canonical],
  ['lang', (p) => p.lang],
  ['page_kind', (p) => p.pageKind],
  ['schema_types', (p) => p.schemaTypes ?? null],
  ['hreflang', (p) => p.hreflangCodes ?? null],
  ['modified_on', (p) => p.modifiedOn ?? null],
  ['compression', (p) => p.compression ?? null],
  ['word_count', (p) => p.wordCount],
  ['response_ms', (p) => p.responseMs],
  ['size_bytes', (p) => p.sizeBytes],
  ['images', (p) => p.images],
  ['inlinks', (p) => p.inlinks],
  ['outlinks', (p) => p.outlinks],
  ['external_links', (p) => p.externalLinks],
  ['in_sitemap', (p) => (p.inSitemap === null ? null : p.inSitemap ? 1 : 0)],
  ['content_hash', (p) => p.contentHash],
  ['main_hash', (p) => p.mainHash],
  ['render_state', (p) => p.render],
  ['lcp_ms', (p) => p.lcpMs],
  ['cls', (p) => p.cls],
  ['inp_ms', (p) => p.inpMs],
  ['fcp_ms', (p) => p.fcpMs],
  ['ttfb_ms', (p) => p.ttfbMs],
  ['tbt_ms', (p) => p.tbtMs],
  ['dom_nodes', (p) => p.domNodes],
];

/** A rule's place in every listing: category order, then registration order */
function rulePosition(categoryId: string, ruleId: string): number {
  const category = categoryDefinitions.findIndex((c) => c.id === categoryId);
  const rule = getRulesByCategory(categoryId).findIndex((r) => r.id === ruleId);
  return (category === -1 ? 999 : category) * 1000 + (rule === -1 ? 999 : rule);
}

/** A finding's details as stored: the page is a column, so not repeated here */
function detailsJson(result: RuleResult, pageUrl: string): string | null {
  if (!result.details) return null;
  const { pageUrl: own, ...rest } = result.details;
  if (own !== undefined && own !== pageUrl) return JSON.stringify(result.details);
  return Object.keys(rest).length > 0 ? JSON.stringify(rest) : null;
}

interface RuleRow {
  id: number;
  sample: RuleTally['passSample'];
  others: RuleTally['otherPasses'];
}

export class PageStore {
  /** Row ids of the rules seen so far, and the pass samples each row holds */
  private rules = new Map<string, RuleRow>();
  /** Row ids of the metric names seen so far */
  private metrics = new Map<string, number>();
  private readonly statements;
  readonly links: LinkStore;
  readonly files: FileStore;

  constructor(
    db: Database.Database,
    /** `audits.id` */
    private readonly auditId: number
  ) {
    this.links = new LinkStore(db, auditId);
    this.files = new FileStore(db, auditId);
    const names = PAGE_COLUMNS.map(([name]) => name);
    this.statements = {
      page: db.prepare(`
        INSERT INTO audit_pages (audit_id, position, ${names.join(', ')}, fail_count, warn_count, not_measured_count)
        VALUES (?, ?, ${names.map(() => '?').join(', ')}, ?, ?, ?)
        ON CONFLICT(audit_id, position) DO UPDATE SET
          ${names.map((name) => `${name} = excluded.${name}`).join(', ')},
          fail_count = fail_count + excluded.fail_count,
          warn_count = warn_count + excluded.warn_count,
          not_measured_count = not_measured_count + excluded.not_measured_count
        RETURNING id
      `),
      // The no-op update makes RETURNING answer for a row that exists
      rule: db.prepare(`
        INSERT INTO audit_rules (audit_id, category_id, rule_id, rule_name, position)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(audit_id, rule_id) DO UPDATE SET position = excluded.position
        RETURNING id
      `),
      counts: db.prepare(`
        UPDATE audit_rules
        SET weight = ?, advisory = ?, pass_pages = ?, warn_pages = ?, fail_pages = ?, not_measured_pages = ?
        WHERE id = ?
      `),
      sample: db.prepare('UPDATE audit_rules SET pass_page_url = ?, pass_message = ?, pass_details_json = ?, pass_more_json = ? WHERE id = ?'),
      finding: db.prepare(`
        INSERT INTO audit_findings (rule_ref, page_id, position, status, score, reason, message, details_json, addresses_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      metricName: db.prepare(`
        INSERT INTO metrics (name, unit) VALUES (?, ?)
        ON CONFLICT(name) DO UPDATE SET unit = excluded.unit
        RETURNING id
      `),
      metric: db.prepare('INSERT OR REPLACE INTO audit_page_metrics (page_id, metric_ref, value) VALUES (?, ?, ?)'),
    };
  }

  /**
   * Write pages and bring their rules' counts up to date. Call it inside a
   * transaction: the counts and the rows they count land together. When that
   * transaction fails, call {@link forget} before trying again.
   */
  write(batch: readonly PageBatchEntry[]): void {
    const touched = new Map<string, { categoryId: string; tally: RuleTally }>();
    for (const { page, categories, links, files } of batch) {
      const listed = categories.flatMap((category) => category.results);
      const count = (status: RuleResult['status']) =>
        listed.filter((result) => (isNotMeasured(result) ? 'not-measured' : result.status) === status).length;
      const { id: pageId } = this.statements.page.get(
        this.auditId,
        page.position,
        ...PAGE_COLUMNS.map(([, read]) => read(page)),
        count('fail'),
        count('warn'),
        count('not-measured')
      ) as { id: number };

      if (links) this.links.writePage(pageId, links);
      if (files) this.files.writePage(pageId, files);
      for (const [name, value] of Object.entries(page.metrics)) {
        // Its column above holds it
        if (name !== 'dom_nodes') this.statements.metric.run(pageId, this.metric(name), value);
      }
      for (const { categoryId, results, tallies } of categories) {
        for (const tally of tallies) touched.set(tally.ruleId, { categoryId, tally });
        for (const result of results) {
          this.statements.finding.run(
            this.rule(categoryId, result.ruleId).id,
            pageId,
            page.position,
            isNotMeasured(result) ? 'not-measured' : result.status,
            result.score,
            result.reason ?? null,
            result.message,
            detailsJson(result, page.url),
            result[ALL_ADDRESSES] ? JSON.stringify(result[ALL_ADDRESSES]) : null
          );
        }
      }
    }
    for (const { categoryId, tally } of touched.values()) this.writeCounts(categoryId, tally);
  }

  /** Drop the row ids remembered from a transaction that was rolled back */
  forget(): void {
    this.rules.clear();
    this.metrics.clear();
    this.links.forget();
    this.files.forget();
  }

  /** Store a rule's counts, replacing what the row held */
  writeCounts(categoryId: string, tally: RuleTally): void {
    const row = this.rule(categoryId, tally.ruleId);
    this.statements.counts.run(
      tally.weight,
      tally.advisory ? 1 : 0,
      tally.passed,
      tally.warned,
      tally.failed,
      tally.notMeasured,
      row.id
    );
    const sample = tally.passSample;
    if (!sample || (sample === row.sample && tally.otherPasses === row.others)) return;
    this.statements.sample.run(
      sample.pageUrl,
      sample.message,
      sample.details ? JSON.stringify(sample.details) : null,
      tally.otherPasses ? JSON.stringify(tally.otherPasses) : null,
      row.id
    );
    row.sample = sample;
    row.others = tally.otherPasses;
  }

  private metric(name: string): number {
    let id = this.metrics.get(name);
    if (id === undefined) {
      const unit = PAGE_METRICS.find((metric) => metric.name === name)?.unit ?? 'count';
      ({ id } = this.statements.metricName.get(name, unit) as { id: number });
      this.metrics.set(name, id);
    }
    return id;
  }

  private rule(categoryId: string, ruleId: string): RuleRow {
    let row = this.rules.get(ruleId);
    if (!row) {
      const { id } = this.statements.rule.get(
        this.auditId,
        categoryId,
        ruleId,
        getRuleById(ruleId)?.name ?? ruleId,
        rulePosition(categoryId, ruleId)
      ) as { id: number };
      this.rules.set(ruleId, (row = { id, sample: undefined, others: undefined }));
    }
    return row;
  }
}

/** An audit's counts per rule, as the engine holds them, grouped by category */
export function readTallies(db: Database.Database, auditId: number): Map<string, RuleTally[]> {
  const rows = db.prepare('SELECT * FROM audit_rules WHERE audit_id = ? ORDER BY position, id').all(auditId) as DbAuditRule[];
  const byCategory = new Map<string, RuleTally[]>();
  for (const row of rows) {
    const list = byCategory.get(row.category_id) ?? [];
    list.push({
      ruleId: row.rule_id,
      weight: row.weight,
      passed: row.pass_pages,
      warned: row.warn_pages,
      failed: row.fail_pages,
      notMeasured: row.not_measured_pages,
      ...(row.advisory === 1 && { advisory: true }),
    });
    byCategory.set(row.category_id, list);
  }
  return byCategory;
}

export interface DbAuditRule {
  id: number;
  audit_id: number;
  category_id: string;
  rule_id: string;
  rule_name: string;
  position: number;
  weight: number;
  advisory: number;
  pass_pages: number;
  warn_pages: number;
  fail_pages: number;
  not_measured_pages: number;
  pass_page_url: string | null;
  pass_message: string | null;
  pass_details_json: string | null;
  /** The next pages it passed on: `[{ pageUrl, message }]` */
  pass_more_json: string | null;
}

/** The passing pages after the first whose own message a rule's row keeps */
export function otherPasses(rule: Pick<DbAuditRule, 'pass_more_json'>): NonNullable<RuleTally['otherPasses']> {
  return rule.pass_more_json ? (JSON.parse(rule.pass_more_json) as NonNullable<RuleTally['otherPasses']>) : [];
}

/**
 * Whether an audit is stored as counts and findings. One that is not was
 * written before schema 10 and has a row per rule per page in `audit_results`.
 */
export function hasRuleCounts(db: Database.Database, auditId: number): boolean {
  return db.prepare('SELECT 1 FROM audit_rules WHERE audit_id = ? LIMIT 1').get(auditId) !== undefined;
}
