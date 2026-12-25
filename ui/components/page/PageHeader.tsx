/** The top of every screen about one page of one audit: its address, the audit it is from, and the page's three views */

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { safeHref } from '../../lib/format.js';
import { pageDiffHref, pageHref, pageHtmlHref, pagesHref } from '../../lib/page-links.js';

export type PageView = 'facts' | 'html' | 'diff';

export function PageHeader({ auditId, url, current, children }: { auditId: string; url: string; current: PageView; children?: ReactNode }) {
  const views: Array<{ view: PageView; label: string; to: string }> = [
    { view: 'facts', label: 'Page', to: pageHref(auditId, url) },
    { view: 'html', label: 'Stored HTML', to: pageHtmlHref(auditId, url) },
    { view: 'diff', label: 'Against another crawl', to: pageDiffHref(auditId, url) },
  ];
  return (
    <>
      <nav aria-label="Up" className="flex flex-wrap gap-x-4 text-[13px] text-[var(--color-text-muted)]">
        <Link to={pagesHref(auditId)} className="hover:text-[var(--color-text)]">
          ← all pages
        </Link>
        <Link to={`/audits/${auditId}`} className="hover:text-[var(--color-text)]">
          the whole audit
        </Link>
      </nav>
      <h1 className="mt-4 text-xl leading-7 font-semibold [overflow-wrap:anywhere]">
        <a href={safeHref(url)} target="_blank" rel="noreferrer" className="hover:underline underline-offset-[3px]" title="Open the page">
          {url} <span aria-hidden="true" className="text-[var(--color-text-muted)] font-normal">↗</span>
        </a>
      </h1>
      {children}
      <nav aria-label="Views of this page" className="segmented w-fit max-w-full flex-wrap mt-4 mb-6">
        {views.map(({ view, label, to }) => (
          <Link key={view} to={to} aria-current={view === current ? 'page' : undefined} className={`segment ${view === current ? 'segment-active' : ''}`}>
            {label}
          </Link>
        ))}
      </nav>
    </>
  );
}
