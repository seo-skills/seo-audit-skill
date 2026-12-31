/**
 * The views of one audit, side by side in its bar: the report, the crawl in
 * numbers, its pages, its links, its issues by folder, its duplicate groups,
 * the files it uses and each issue over the site's audits.
 */

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { pagesHref } from '../../lib/page-links.js';
import { duplicatesHref, filesHref, foldersHref, historyHref, linksHref, overviewHref } from '../../lib/site-view-links.js';

export type AuditView = 'report' | 'overview' | 'pages' | 'links' | 'folders' | 'duplicates' | 'files' | 'history';

const VIEWS: ReadonlyArray<{ view: AuditView; label: string; to: (auditId: string) => string; crawl?: true }> = [
  { view: 'report', label: 'Report', to: (id) => `/audits/${id}` },
  // The numbers of one page are its panel
  { view: 'overview', label: 'Overview', to: (id) => overviewHref(id), crawl: true },
  { view: 'pages', label: 'Pages', to: (id) => pagesHref(id) },
  { view: 'links', label: 'Links', to: (id) => linksHref(id) },
  // One page is in one folder, and a duplicate of nothing
  { view: 'folders', label: 'By folder', to: (id) => foldersHref(id), crawl: true },
  { view: 'duplicates', label: 'Duplicates', to: (id) => duplicatesHref(id), crawl: true },
  { view: 'files', label: 'Files', to: (id) => filesHref(id) },
  { view: 'history', label: 'Issue history', to: (id) => historyHref(id) },
];

export function AuditNav({ auditId, current, crawl = true }: { auditId: string; /** Null on a screen that is none of them, like the comparison of two audits */ current: AuditView | null; /** The audit read more than one page */ crawl?: boolean }) {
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

/** The bar on top of every screen about an audit: the way up to the site's audits, the audit's views, and what can be done here */
export function AuditBar({ domain, children, ...nav }: { /** Undefined while it is read */ domain: string | undefined; children?: ReactNode } & Parameters<typeof AuditNav>[0]) {
  return (
    <div className="flex flex-wrap items-center gap-2 py-4">
      <Link to={domain ? `/?domain=${encodeURIComponent(domain)}` : '/'} className="text-[13px] text-[var(--color-text-muted)] hover:text-[var(--color-text)] mr-auto">
        ← {domain && `${domain} `}history
      </Link>
      <AuditNav {...nav} />
      {children}
    </div>
  );
}
