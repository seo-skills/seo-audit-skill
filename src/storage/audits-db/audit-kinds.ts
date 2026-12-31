/**
 * Crawls and audits of one page: a site has a history of each, and an audit is
 * held against the one before it in its own.
 */
import type Database from 'better-sqlite3';
import { parseSqliteUtc } from '../sqlite-time.js';
import { scoringModelDiffers, scoringVersionOf } from './scoring-model.js';
import type { RuleHistoryQuery } from './site-views-model.js';

/** The crawl flag of a run; an audit that kept no run options is a crawl when it has several pages */
export const IS_CRAWL = `COALESCE(CASE WHEN json_valid(run_json) THEN json_extract(run_json, '$.crawl') END, pages_audited > 1)`;

/** The scoring model a run recorded */
const SCORING_MODEL = `CASE WHEN json_valid(run_json) THEN json_extract(run_json, '$.scoringVersion') END`;
const modelOf = (row: { model: unknown }) => scoringVersionOf({ scoringVersion: row.model as number });

/** The same as `IS_CRAWL`, of an audit already read */
export function isCrawl(audit: { run: { crawl?: boolean } | null; pagesAudited: number }): boolean {
  return audit.run?.crawl ?? audit.pagesAudited > 1;
}

export interface HistoryAudits {
  /** Oldest first, the audit asked for last */
  ids: number[];
  /** Audits of the same time left out, by why */
  leftOut: { partial: number; otherKind: number };
}

/** The audits of a site up to and including one of them */
export function historyAudits(db: Database.Database, auditId: number, query: Pick<RuleHistoryQuery, 'limit' | 'partial' | 'allKinds'> = {}): HistoryAudits {
  const rows = db
    .prepare(
      `SELECT a.id, a.status, ${IS_CRAWL.replace(/run_json|pages_audited/g, 'a.$&')} AS crawl
       FROM audits a JOIN audits me ON me.id = @id
       WHERE a.domain = me.domain AND (a.started_at < me.started_at OR (a.started_at = me.started_at AND a.id <= me.id))
         AND (a.id = me.id OR a.status <> 'running')
       ORDER BY a.started_at DESC, a.id DESC`
    )
    .all({ id: auditId }) as Array<{ id: number; status: string; crawl: number }>;
  const crawl = rows[0]?.crawl;
  const { limit = 10, partial = true, allKinds = false } = query;
  const ids: number[] = [];
  const leftOut = { partial: 0, otherKind: 0 };
  for (const row of rows) {
    if (ids.length === limit) break;
    if (row.id !== auditId) {
      if (!allKinds && row.crawl !== crawl) {
        leftOut.otherKind++;
        continue;
      }
      if (!partial && row.status !== 'completed') {
        leftOut.partial++;
        continue;
      }
    }
    ids.push(row.id);
  }
  return { ids: ids.reverse(), leftOut };
}

/** Fewer pages apart than this is a small site that grew, not another coverage */
const FAR_APART = 5;

/** Whether one audit read less than half of what the other did. One line for the warning of Compare, the audits it passes over and its gates */
export function readFarLess(pages: number, than: number): boolean {
  return pages * 2 < than && than - pages >= FAR_APART;
}

/** Whether two audits covered the site too differently for their scores to be held against each other, whichever read less. An audit of no page covered nothing to compare. */
export function coverDifferently(a: number, b: number): boolean {
  const [less, more] = a < b ? [a, b] : [b, a];
  return less > 0 && readFarLess(less, more);
}

/**
 * Which of the audits before one it is held against, the last first: the last
 * that did not read far less of the site. One way only: a crawl that reads far
 * less than the one before it may be a site that broke, so it is held against
 * that one. With no better audit it is the last, and nothing is passed over.
 */
export function chooseBaseline<T>(earlier: Iterable<T>, pagesOf: (audit: T) => number, pages: number): { baseline: T | null; passedOver: T[] } {
  const passedOver: T[] = [];
  for (const baseline of earlier) {
    if (!readFarLess(pagesOf(baseline), pages)) return { baseline, passedOver };
    passedOver.push(baseline);
  }
  return { baseline: passedOver[0] ?? null, passedOver: [] };
}

/**
 * The completed audit one is compared with when none is named, by `audits.id`,
 * and the later ones passed over for it. It is of the same kind: a score of
 * one page says nothing of a site's.
 */
export function baselineOf(db: Database.Database, auditId: number): { baseline: number | null; passedOver: number[] } {
  const ids = historyAudits(db, auditId, { limit: Infinity, partial: false }).ids.reverse();
  const pages = new Map(
    db.prepare('SELECT id, pages_audited FROM audits WHERE id IN (SELECT value FROM json_each(?))').raw().all(JSON.stringify(ids)) as Array<[number, number]>
  );
  return chooseBaseline(ids.slice(1), (id) => pages.get(id)!, pages.get(auditId) ?? 0);
}

/** The completed audit before one, whatever its kind or size; null when there is none */
export function previousOfAnyKind(db: Database.Database, auditId: number): number | null {
  const { ids } = historyAudits(db, auditId, { limit: 2, partial: false, allKinds: true });
  return ids.length === 2 ? ids[0]! : null;
}

/** An audit next to the one `baselineOf` gives */
export interface AuditStanding {
  crawl: boolean;
  /** `audits.id` of the audit it is held against; null when there is none, and for an audit that is not completed */
  previousId: number | null;
  /** Null with no audit before it, and when either audited no page, so has no score */
  change: number | null;
  /** Null when there is no `change` to believe or doubt */
  scoringModelChanged: boolean | null;
  /** One of the two read far less of the site (`coverDifferently`); null when there is no `change` */
  coverageDiffers: boolean | null;
  /** The scoring models behind `change`; null with no audit before it */
  scoringVersions: { previous: number | null; current: number | null } | null;
}

/** How every audit stands next to the one before it, by `audits.id`: one read, however many are listed */
export function auditStandings(db: Database.Database, domain?: string): Map<number, AuditStanding> {
  const rows = db
    .prepare(
      `SELECT id, domain, status, overall_score AS score, pages_audited AS pages, ${IS_CRAWL} AS crawl,
         ${SCORING_MODEL} AS model
       FROM audits ${domain === undefined ? '' : 'WHERE domain = @domain'} ORDER BY started_at, id`
    )
    .all(domain === undefined ? {} : { domain }) as Array<{ id: number; domain: string; status: string; score: number; pages: number; crawl: number; model: unknown }>;
  // The last first
  const earlier = new Map<string, typeof rows>();
  return new Map(
    rows.map((row): [number, AuditStanding] => {
      const kind = `${row.crawl} ${row.domain}`;
      const before = earlier.get(kind) ?? [];
      earlier.set(kind, before);
      const previous = row.status === 'completed' ? chooseBaseline(before, ({ pages }) => pages, row.pages).baseline : null;
      if (row.status === 'completed') before.unshift(row);
      const scored = previous !== null && previous.pages > 0 && row.pages > 0;
      const scoringVersions = previous ? { previous: modelOf(previous), current: modelOf(row) } : null;
      return [
        row.id,
        {
          crawl: Boolean(row.crawl),
          previousId: previous?.id ?? null,
          change: scored ? row.score - previous.score : null,
          scoringModelChanged: scored && scoringVersions ? scoringModelDiffers(scoringVersions.previous, scoringVersions.current) : null,
          coverageDiffers: scored ? coverDifferently(previous.pages, row.pages) : null,
          scoringVersions,
        },
      ];
    })
  );
}

/**
 * One point of a domain's score history.
 */
export interface ScoreTrendPoint {
  auditId: string;
  score: number;
  date: Date;
  /** null for audits stored before 3.4.0 */
  engineVersion: string | null;
  /**
   * The scoring model that produced `score`; null when the audit does not
   * record one (stored before 7.0.0; before 5.0.0 for `analyze`). See
   * `scoring-model.ts`.
   */
  scoringVersion: number | null;
  /** How many pages the score is of */
  pagesAudited: number;
  /** Of a crawl, and not of an audit of one page */
  crawl: boolean;
}

/** The last scores of a site's audits of one kind, by `trendKey`, oldest first */
export function kindTrends(db: Database.Database, limit: number): Map<string, ScoreTrendPoint[]> {
  const rows = db
    .prepare(
      `SELECT * FROM (
         SELECT audit_id AS auditId, domain, crawl, overall_score AS score, started_at AS date, engine_version AS engineVersion, model, pages_audited AS pagesAudited,
           ROW_NUMBER() OVER (PARTITION BY domain, crawl ORDER BY started_at DESC, id DESC) AS place
         FROM (SELECT *, ${IS_CRAWL} AS crawl, ${SCORING_MODEL} AS model FROM audits WHERE status = 'completed' AND pages_audited > 0)
       ) WHERE place <= ? ORDER BY domain, place DESC`
    )
    .all(limit) as Array<Omit<ScoreTrendPoint, 'date' | 'scoringVersion' | 'crawl'> & { domain: string; crawl: number; date: string; model: unknown }>;
  const trends = new Map<string, ScoreTrendPoint[]>();
  for (const row of rows) {
    const key = trendKey(row.domain, Boolean(row.crawl));
    const { auditId, score, engineVersion, pagesAudited } = row;
    const point = { auditId, score, date: parseSqliteUtc(row.date), engineVersion, scoringVersion: modelOf(row), pagesAudited, crawl: Boolean(row.crawl) };
    trends.set(key, [...(trends.get(key) ?? []), point]);
  }
  return trends;
}

export const trendKey = (domain: string, crawl: boolean) => `${domain} ${crawl ? 'crawl' : 'page'}`;
