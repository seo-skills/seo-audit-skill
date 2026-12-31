/**
 * The screens of one audit, as a menu: which there are, how many rows the
 * lists have, and under the Overview its sections while it is open. It lists
 * screens, never categories.
 *
 * It only draws; `AuditShell` reads what it needs and puts it on the screen.
 */

import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import type { MenuCounts } from '../../../electron/shared/ipc-types.js';
import { STAY } from '../../lib/navigation.js';
import { pagesHref } from '../../lib/page-links.js';
import { OVERVIEW_PARTS } from '../../lib/site-reports.js';
import { compareHref, duplicatesHref, filesHref, foldersHref, historyHref, linksHref, overviewHref, reportHref } from '../../lib/site-view-links.js';
import { amount, number, type ChartUnit } from '../charts/model.js';

export type AuditView = 'report' | 'overview' | 'pages' | 'links' | 'files' | 'folders' | 'duplicates' | 'history' | 'compare';

interface Entry {
  view: AuditView;
  label: string;
  to: (auditId: string) => string;
  /** One page has no such screen: its numbers are its panel, it is in one folder, and a duplicate of nothing */
  crawl?: true;
  count?: { of: Exclude<keyof MenuCounts, 'auditId'>; unit: ChartUnit };
}

/** In groups: what to do, what there is, and over time */
const MENU: ReadonlyArray<readonly Entry[]> = [
  [
    { view: 'report', label: 'Report', to: reportHref, count: { of: 'fixes', unit: ['fix', 'fixes'] } },
    { view: 'overview', label: 'Overview', to: (id) => overviewHref(id), crawl: true },
  ],
  [
    { view: 'pages', label: 'All pages', to: (id) => pagesHref(id), count: { of: 'pages', unit: ['page', 'pages'] } },
    { view: 'links', label: 'All links', to: (id) => linksHref(id), count: { of: 'links', unit: ['link', 'links'] } },
    { view: 'files', label: 'All files', to: (id) => filesHref(id), count: { of: 'files', unit: ['file', 'files'] } },
    { view: 'folders', label: 'By folder', to: (id) => foldersHref(id), crawl: true },
    { view: 'duplicates', label: 'Duplicate groups', to: (id) => duplicatesHref(id), crawl: true, count: { of: 'openDuplicateGroups', unit: ['open group', 'open groups'] } },
  ],
  [
    { view: 'history', label: 'Issue history', to: (id) => historyHref(id) },
    { view: 'compare', label: 'Compare', to: (id) => compareHref(id) },
  ],
];

const entryOf = (view: AuditView): Entry | undefined => MENU.flat().find((entry) => entry.view === view);

export const viewLabel = (view: AuditView | null): string => (view && entryOf(view)?.label) || 'Views';

/** The same screen of another audit; its report when that audit has no such screen */
export function sameView(view: AuditView | null, auditId: string, crawl: boolean): string {
  const entry = view && entryOf(view);
  return entry && (crawl || !entry.crawl) ? entry.to(auditId) : reportHref(auditId);
}

/** Which audit and which of its screens an address is; null for an address of neither */
export function auditAddress(pathname: string): { auditId: string; view: AuditView | null } | null {
  const [, root, auditId, rest] = /^\/(audits|compare)\/([^/]+)(?:\/([^/]+))?/.exec(pathname) ?? [];
  if (!auditId) return null;
  if (root === 'compare') return { auditId, view: 'compare' };
  // An issue is a part of the report it was opened from
  if (!rest || rest === 'issues') return { auditId, view: 'report' };
  return { auditId, view: MENU.flat().find(({ view }) => view === rest)?.view ?? null };
}

export function AuditMenu({
  auditId,
  current,
  crawl = true,
  counts,
  section,
  against,
  onPick,
}: {
  auditId: string;
  /** Null on a screen that is none of them */
  current: AuditView | null;
  /** The audit read more than one page */
  crawl?: boolean;
  /** Without them, and for a list the audit did not store, there is no number */
  counts?: MenuCounts | null;
  /** The section of the Overview that is shown */
  section?: string;
  /** The audit the Overview is compared with, which its other sections keep */
  against?: string;
  onPick?: () => void;
}) {
  const groups = MENU.map((group) => group.filter((entry) => crawl || !entry.crawl || entry.view === current)).filter((group) => group.length > 0);
  return (
    <nav aria-label="Views of this audit" className="audit-menu">
      {groups.map((group) => (
        <div key={group[0]!.view} className="audit-menu-group">
          {group.map(({ view, label, to, count }) => {
            const rows = count && counts?.[count.of];
            return (
              <Fragment key={view}>
                <Link to={to(auditId)} aria-current={view === current ? 'page' : undefined} className="audit-menu-item" onClick={onPick}>
                  <span>{label}</span>
                  {count && rows != null && (
                    <span className="figure" title={amount(rows, count.unit)}>
                      {' '}
                      {number(rows)}
                    </span>
                  )}
                </Link>
                {view === 'overview' && view === current && (
                  <div role="group" aria-label="Sections of the overview" className="audit-menu-sections">
                    {OVERVIEW_PARTS.map(({ id, label: name }) => (
                      <Link
                        key={id}
                        to={overviewHref(auditId, { section: id, against })}
                        state={STAY}
                        preventScrollReset
                        aria-current={id === section ? 'true' : undefined}
                        className="audit-menu-section"
                        onClick={() => {
                          // From far down a long section, the next one starts at its own top
                          window.scrollTo({ top: 0, behavior: 'instant' });
                          onPick?.();
                        }}
                      >
                        {name}
                      </Link>
                    ))}
                  </div>
                )}
              </Fragment>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
