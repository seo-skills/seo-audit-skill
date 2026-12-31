/**
 * How many rows each list of an audit has, in one read, for the menu beside
 * its screens. Each number is the total the list opens with.
 */
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { duplicateGroups } from '../storage/audits-db/duplicate-groups.js';
import { urlCounts, type UrlCounts } from '../storage/audits-db/page-explorer.js';
import { getAuditDetail } from './queries.js';
import { listAuditFiles } from './files.js';
import { listAllLinks } from './links.js';

/** Null is a list this audit did not store, which is not a list of nothing */
export interface MenuCounts {
  auditId: string;
  /** Rows of the page list: `urls` says how many of them are files */
  pages: number | null;
  urls: UrlCounts | null;
  links: number | null;
  files: number | null;
  /** Groups of duplicates that nothing settles yet; null for one page, and when their state is not known */
  openDuplicateGroups: number | null;
  /** All of them, which the list opens with: the open ones and those that something settles */
  duplicateGroups: number | null;
  /** The checks of the fix queue: scored ones that failed or warned, without those the configuration ignores */
  fixes: number | null;
}

/** An audit's lists, counted; null when there is no such audit */
export function getMenuCounts(db: AuditsDatabase, auditId: string): MenuCounts | null {
  const detail = getAuditDetail(db, auditId);
  if (!detail) return null;
  const { audit, result } = detail;
  const raw = db.getDb();
  const urls = urlCounts(raw, audit.id);
  const links = listAllLinks(db, auditId, { limit: 0 })!;
  const files = listAuditFiles(db, auditId, { limit: 0 })!;
  // Without page rows the groups are known, and which of them are open is not
  const kinds = urls ? duplicateGroups(raw, audit.id, { limit: 0, members: 0 }).kinds.filter((kind) => kind.unavailable === null) : [];
  const rules = result.categoryResults.flatMap((category) => category.results);
  return {
    auditId,
    pages: urls && urls.total,
    urls,
    links: links.stored ? links.total : null,
    files: files.stored ? files.total : null,
    openDuplicateGroups: kinds.length > 0 ? kinds.reduce((sum, kind) => sum + kind.openGroups, 0) : null,
    duplicateGroups: kinds.length > 0 ? kinds.reduce((sum, kind) => sum + kind.groups, 0) : null,
    fixes:
      audit.pagesAudited > 0
        ? rules.filter((rule) => (rule.status === 'fail' || rule.status === 'warn') && !rule.advisory && rule.overridden?.priority !== 'ignore').length
        : null,
  };
}
