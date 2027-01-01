/**
 * Where an issue is on the site: its pages by folder, or by host when the
 * crawl covered several. Read when it is drawn, so a queue of 60 fixes asks
 * only for the one that is opened.
 */

import { Link } from 'react-router-dom';
import type { AuditFoldersDto } from '../../electron/shared/ipc-types.js';
import { getReads } from '../lib/api-client.js';
import { useAsync } from '../lib/hooks.js';
import { folderKey } from '../lib/folder-tree.js';
import { pagesHref } from '../lib/page-links.js';
import { readableUrl } from '../lib/url-display.js';
import { foldersHref } from '../lib/site-view-links.js';
import { PAGES, type BarPart, type ChartTone } from './charts/index.js';
import { BarsOrList } from './BarsOrList.js';

/** Folders of a host that are read; a host with as many may have more */
const LISTED = 50;

/** The bars of one check: the folders of the only host with it, or the hosts, and what is in no folder */
export function whereParts({ folders }: Pick<AuditFoldersDto, 'folders'>, auditId: string, ruleId: string, tone: ChartTone): BarPart[] {
  const issue = `issue=${ruleId}`;
  const [host, ...others] = folders;
  const within = host && others.length === 0 ? (host.children ?? []) : [];
  const rows = within.length > 0 ? within : folders;
  const parts = rows.map((row): BarPart => ({
    id: folderKey(row),
    label: readableUrl(within.length > 0 ? row.path : row.host),
    value: row.affectedPages,
    tone,
    to: pagesHref(auditId, `folder=${folderKey(row)}`, issue),
  }));
  // The start page, and pages that stand beside the folders. Not said when the list of folders was cut.
  const beside = host && within.length > 0 && within.length < LISTED ? host.affectedPages - within.reduce((sum, row) => sum + row.affectedPages, 0) : 0;
  if (beside > 0) parts.push({ id: 'beside', label: 'in no folder', value: beside, tone, to: null });
  return parts.sort((a, b) => b.value! - a.value!);
}

export function IssueWhere({ auditId, ruleId, total, tone, most, nameWidth }: { auditId: string; ruleId: string; /** Pages with it */ total: number; tone: ChartTone; /** Rows drawn; the link has the rest */ most: number; nameWidth?: number }) {
  const read = useAsync(() => getReads().listFolders(auditId, { ruleIds: [ruleId], affected: true, depth: 2, limit: LISTED }), [auditId, ruleId]);
  const parts = read.data ? whereParts(read.data, auditId, ruleId, tone) : [];
  if (read.error && !read.data) return <p className="text-[13px] text-[var(--color-text-secondary)]">The folders could not be read.</p>;
  if (read.data && parts.length === 0) return <p className="text-[13px] text-[var(--color-text-secondary)]">{read.data.notice ?? 'No folder has it.'}</p>;
  const left = parts.length - most;
  return (
    <div aria-busy={read.loading} className="min-w-0">
      {parts.length > 0 && <BarsOrList label="Pages with it, by folder" kind="ranges" unit={PAGES} total={total} parts={parts.slice(0, most)} nameWidth={nameWidth} />}
      <Link to={foldersHref(auditId, { check: ruleId })} className="report-hit report-link text-[13px]">
        Open by folder{left > 0 ? `, ${left} more` : ''}
      </Link>
    </div>
  );
}
