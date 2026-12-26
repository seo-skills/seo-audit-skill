/**
 * The views of one audit, side by side in its bar: the report, its pages, its
 * issues by folder, its duplicate groups and each issue over the site's audits.
 */

import { Link } from 'react-router-dom';
import { pagesHref } from '../../lib/page-links.js';
import { duplicatesHref, foldersHref, historyHref } from '../../lib/site-view-links.js';

export type AuditView = 'report' | 'pages' | 'folders' | 'duplicates' | 'history';

const VIEWS: ReadonlyArray<{ view: AuditView; label: string; to: (auditId: string) => string; crawl?: true }> = [
  { view: 'report', label: 'Report', to: (id) => `/audits/${id}` },
  { view: 'pages', label: 'Pages', to: (id) => pagesHref(id) },
  // One page is in one folder, and a duplicate of nothing
  { view: 'folders', label: 'By folder', to: (id) => foldersHref(id), crawl: true },
  { view: 'duplicates', label: 'Duplicates', to: (id) => duplicatesHref(id), crawl: true },
  { view: 'history', label: 'Issue history', to: (id) => historyHref(id) },
];

export function AuditNav({ auditId, current, crawl = true }: { auditId: string; current: AuditView; /** The audit read more than one page */ crawl?: boolean }) {
  return (
    <nav className="segmented flex-wrap" aria-label="Views of this audit">
      {VIEWS.filter((one) => crawl || !one.crawl || one.view === current).map(({ view, label, to }) => (
        <Link key={view} to={to(auditId)} aria-current={view === current ? 'page' : undefined} className={`segment ${view === current ? 'segment-active' : ''}`}>
          {label}
        </Link>
      ))}
    </nav>
  );
}
