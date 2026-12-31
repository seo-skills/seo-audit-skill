/** Addresses of an audit's other views: its report, one of its issues, a comparison, overview, links, files, issues by folder, issue history, duplicate groups */

import type { DuplicateKind, FileQuery } from '../../electron/shared/ipc-types.js';
import type { OverviewPart } from './site-reports.js';

const address = (auditId: string, view: string, params: Record<string, string | undefined>): string => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  const query = search.toString();
  return `/audits/${auditId}/${view}${query ? `?${query}` : ''}`;
};

export const reportHref = (auditId: string): string => `/audits/${auditId}`;

/** One issue of the audit: what it is worth, how to fix it, and its pages */
export const issueHref = (auditId: string, ruleId: string): string => `/audits/${auditId}/issues/${encodeURIComponent(ruleId)}`;

/** An audit and the one before it of its kind, or the one named */
export const compareHref = (auditId: string, against?: string): string => `/compare/${auditId}${against ? `/${against}` : ''}`;

/** The crawl in numbers, at a section, or at a glance without one; `against` is an audit to compare with, or `none` */
export const overviewHref = (auditId: string, { section, against }: { section?: OverviewPart; against?: string } = {}): string => address(auditId, 'overview', { section: section === 'glance' ? undefined : section, against });

/** What a list of the audit's links can be opened with; `list` is one of `LINK_LISTS` */
export type LinksAddress = Partial<Record<'list' | 'scope' | 'check' | 'type' | 'rel' | 'placement' | 'status' | 'search' | 'target' | 'anchor' | 'withoutAnchor' | 'self' | 'repeated' | 'sort', string>>;

/** Every link of the audit, the URLs they lead to, or their texts */
export const linksHref = (auditId: string, query: LinksAddress = {}): string => address(auditId, 'links', query);

/** Issues by folder, of one check or category when named */
export const foldersHref = (auditId: string, { check, category }: { check?: string; category?: string } = {}): string => address(auditId, 'folders', { check, category });

/** One check over the site's audits; without it, every check */
export const historyHref = (auditId: string, check?: string): string => address(auditId, 'history', { check });

/** Duplicate groups: of a kind, or the ones a page is in; `open` is a group's id */
export const duplicatesHref = (auditId: string, { kind, url, open }: { kind?: DuplicateKind; url?: string; open?: string } = {}): string =>
  address(auditId, 'duplicates', { kind, url, open });

/** The images, scripts and stylesheets the pages use, by the filters of the API */
export const filesHref = (auditId: string, query: Omit<FileQuery, 'limit' | 'offset' | 'uses' | 'usesOffset'> = {}): string => address(auditId, 'files', query);
