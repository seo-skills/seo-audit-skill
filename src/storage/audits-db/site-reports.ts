/**
 * An audit in numbers and distributions, section by section, beside those of
 * the crawl before it.
 *
 * Nothing extra is stored for it: every number is read off the pages, links
 * and results of the audit. The sections are in `site-reports/`; how a number
 * of pages stays equal to the list it opens is in `site-reports/draft.ts`.
 */
import type Database from 'better-sqlite3';
import { parseSqliteUtc } from '../sqlite-time.js';
import { PageQueryError } from './page-explorer-model.js';
import { historyAudits } from './rule-history.js';
import { REPORT_SECTIONS, type ReportSectionId, type SiteReportQuery, type SiteReports } from './site-reports-model.js';
import { aiSection } from './site-reports/ai.js';
import { contentSection } from './site-reports/content.js';
import { compared, readSection, ReportSource, type SectionReader, type SettledSection } from './site-reports/draft.js';
import { duplicatesSection } from './site-reports/duplicates.js';
import { filesSection } from './site-reports/files.js';
import { indexabilitySection } from './site-reports/indexability.js';
import { linksSection } from './site-reports/links.js';
import { pagesSection } from './site-reports/pages.js';
import { redirectsSection } from './site-reports/redirects.js';
import { languagesSection, socialSection } from './site-reports/rules.js';
import { speedSection } from './site-reports/speed.js';

/**
 * What reads each section. One that is not here is left out of the answer.
 * A reader returns a draft whose pages are counted for it, or a finished
 * `ReportSection`.
 */
const READERS: Partial<Record<ReportSectionId, SectionReader>> = {
  pages: pagesSection,
  indexability: indexabilitySection,
  links: linksSection,
  redirects: redirectsSection,
  content: contentSection,
  duplicates: duplicatesSection,
  social: socialSection,
  languages: languagesSection,
  speed: speedSection,
  files: filesSection,
  ai: aiSection,
};

/** The sections there are, in the order they are shown */
export const READABLE_SECTIONS: readonly ReportSectionId[] = (Object.keys(REPORT_SECTIONS) as ReportSectionId[]).filter((id) => READERS[id]);

const DEFAULT_TOP = 10;

interface AuditRow {
  id: number;
  auditId: string;
  domain: string;
  startedAt: string;
  status: string;
}
const COLUMNS = 'id, audit_id AS auditId, domain, started_at AS startedAt, status';

/**
 * The reports of an audit
 *
 * @param auditId - `audits.id`
 * @throws {PageQueryError} When it asks to compare with an audit that is not stored
 */
export function siteReports(db: Database.Database, auditId: number, query: SiteReportQuery = {}): SiteReports {
  const audit = db.prepare(`SELECT ${COLUMNS} FROM audits WHERE id = ?`).get(auditId) as AuditRow;
  const before = auditBefore(db, audit, query.against);
  const other = typeof before === 'string' ? null : before;
  const wanted = READABLE_SECTIONS.filter((id) => !query.sections?.length || query.sections.includes(id));
  const top = query.top ?? DEFAULT_TOP;
  const read = (id: number, rows: number): SettledSection[] => {
    const source = new ReportSource(db, id, rows);
    return wanted.map((section) => readSection(source, section, READERS[section]!));
  };
  // A row of a ranking may have been far down the other audit's
  const earlier = new Map(other ? read(other.id, Number.POSITIVE_INFINITY).map((section) => [section.id, section]) : []);
  const when = ({ startedAt }: AuditRow) => parseSqliteUtc(startedAt).toISOString();
  return {
    auditId: audit.auditId,
    domain: audit.domain,
    startedAt: when(audit),
    previous: other && { auditId: other.auditId, domain: other.domain, startedAt: when(other) },
    notCompared: typeof before === 'string' ? before : null,
    sections: read(auditId, top < 0 ? Number.POSITIVE_INFINITY : top).map((section) => compared(section, earlier.get(section.id))),
  };
}

/** The audit to compare with: the one asked for, or the completed one of the same kind before it, as an issue's history has them. Without one, why. */
function auditBefore(db: Database.Database, audit: AuditRow, against: string | null | undefined): AuditRow | string {
  if (against === null) return 'Not compared with another audit.';
  if (against !== undefined) {
    const asked = db.prepare(`SELECT ${COLUMNS} FROM audits WHERE audit_id = ?`).get(against) as AuditRow | undefined;
    if (!asked) throw new PageQueryError(`There is no stored audit "${against}" to compare with.`, 'Name an audit by its id, or "none" to compare with no audit.');
    return asked;
  }
  // Part of a site is not fewer pages: a crawl that did not finish is held against none unless asked
  if (audit.status !== 'completed') return `This crawl ${audit.status === 'running' ? 'is still running' : 'did not finish'}, so it is not compared.`;
  const { ids } = historyAudits(db, audit.id, { limit: 2, partial: false });
  return ids.length === 2 ? (db.prepare(`SELECT ${COLUMNS} FROM audits WHERE id = ?`).get(ids[0]) as AuditRow) : 'There is no earlier crawl of this site to compare with.';
}
