/** Addresses of an audit's other views: overview, issues by folder, issue history, duplicate groups */

import type { DuplicateKind } from '../../electron/shared/ipc-types.js';
import type { ReportSectionId } from '../../src/storage/audits-db/site-reports-model.js';

const address = (auditId: string, view: string, params: Record<string, string | undefined>): string => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  const query = search.toString();
  return `/audits/${auditId}/${view}${query ? `?${query}` : ''}`;
};

/** The crawl in numbers, at a section; `against` is an audit to compare with, or `none` */
export const overviewHref = (auditId: string, { section, against }: { section?: ReportSectionId; against?: string } = {}): string => address(auditId, 'overview', { section, against });

/** Issues by folder, of one check or category when named */
export const foldersHref = (auditId: string, { check, category }: { check?: string; category?: string } = {}): string => address(auditId, 'folders', { check, category });

/** One check over the site's audits; without it, every check */
export const historyHref = (auditId: string, check?: string): string => address(auditId, 'history', { check });

/** Duplicate groups: of a kind, or the ones a page is in; `open` is a group's id */
export const duplicatesHref = (auditId: string, { kind, url, open }: { kind?: DuplicateKind; url?: string; open?: string } = {}): string =>
  address(auditId, 'duplicates', { kind, url, open });
