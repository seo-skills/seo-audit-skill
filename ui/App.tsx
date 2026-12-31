/**
 * The app shell.
 *
 * One React app, two hosts. Electron loads it from `file://`, where only a
 * hash router works; `seomator serve` serves it over HTTP, where real paths
 * are what a user expects to be able to bookmark and share.
 */

import { useEffect } from 'react';
import { HashRouter, BrowserRouter, Routes, Route, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { AuditShell } from './components/shell/AuditShell.js';
import { ChartTips } from './components/charts/ChartTips.js';
import { Header } from './components/Header.js';
import { JumpLink } from './components/JumpLink.js';
import { PageError } from './components/PageError.js';
import { copyWholeUrls } from './lib/copy-urls.js';
import { pagesHref } from './lib/page-links.js';
import { RouteEffects } from './lib/navigation.js';
import { movedPageAddress, type OLD_PAGE_VIEWS } from './lib/panel-address.js';
import { HomePage } from './pages/HomePage.js';
import { AuditDetailPage } from './pages/AuditDetailPage.js';
import { ComparePage } from './pages/ComparePage.js';
import { PagesPage } from './pages/PagesPage.js';
import { OverviewPage } from './pages/OverviewPage.js';
import { LinksPage } from './pages/LinksPage.js';
import { FoldersPage } from './pages/FoldersPage.js';
import { DuplicatesPage } from './pages/DuplicatesPage.js';
import { FilesPage } from './pages/FilesPage.js';
import { IssueHistoryPage } from './pages/IssueHistoryPage.js';
import { RunPage } from './pages/RunPage.js';
import { getHost } from './lib/api-client.js';
import { useRunFeed } from './hooks/useAudit.js';
import { FindBar } from './components/FindBar.js';
import { Shortcuts } from './components/Shortcuts.js';
import { MenuCommands } from './components/MenuCommands.js';

export function App() {
  const host = getHost();
  useRunFeed();
  useEffect(copyWholeUrls, []);
  const Router = host === 'electron' ? HashRouter : BrowserRouter;

  return (
    <Router>
      <RouteEffects />
      <Shortcuts />
      {host === 'electron' && <MenuCommands />}
      <SkipLinks />
      <Header canRunAudits />
      <AuditShell>
      <main id="main">
        {/* All but the page panel, which stands beside it: covered by the panel, it is put out of reach */}
        <div id="screen">
        <Routes>
          <Route path="/" element={<HomePage />} />
          {/* The old two-tab shell linked here; keep the URL working. */}
          <Route path="/history" element={<Navigate to="/" replace />} />
          <Route path="/audits/:id" element={<AuditDetailPage />} />
          <Route path="/audits/:id/overview" element={<OverviewPage />} />
          <Route path="/audits/:id/pages" element={<PagesPage />} />
          {/* A page had screens of its own before the panel; their addresses are bookmarked and shared */}
          <Route path="/audits/:id/page" element={<MovedPage from="page" />} />
          <Route path="/audits/:id/page/html" element={<MovedPage from="html" />} />
          <Route path="/audits/:id/page/diff" element={<MovedPage from="diff" />} />

          <Route path="/audits/:id/issues/:ruleId" element={<IssueRoute />} />
          <Route path="/audits/:id/links" element={<LinksPage />} />
          <Route path="/audits/:id/folders" element={<FoldersPage />} />
          <Route path="/audits/:id/duplicates" element={<DuplicatesPage />} />
          <Route path="/audits/:id/files" element={<FilesPage />} />
          <Route path="/audits/:id/history" element={<IssueHistoryPage />} />
          <Route path="/compare/:id" element={<ComparePage />} />
          <Route path="/compare/:id/:against" element={<ComparePage />} />
          <Route path="/compare/:id/:against/page" element={<MovedPage from="compared" />} />
          <Route path="/run" element={<RunPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
        </div>
      </main>
      </AuditShell>
      <ChartTips />
      {host === 'electron' && <FindBar />}
    </Router>
  );
}

function MovedPage({ from }: { from: (typeof OLD_PAGE_VIEWS)[number] }) {
  const { id = '', against } = useParams();
  const [params] = useSearchParams();
  const to = movedPageAddress(from, id, against, params);
  return to ? <Navigate to={to} replace /> : <PageError kind="not-found" message="This address names no page." />;
}

/** A report is long: its queue is one step from the start of the page */
function SkipLinks() {
  const { pathname } = useLocation();
  return (
    <>
      <JumpLink to="main" className="skip-link">
        Skip to content
      </JumpLink>
      {/^\/audits\/[^/]+\/?$/.test(pathname) && (
        <JumpLink to="fix-queue" className="skip-link">
          Skip to the fix queue
        </JumpLink>
      )}
    </>
  );
}

/** An issue has no screen of its own yet: its address leads to its pages */
function IssueRoute() {
  const { id = '', ruleId = '' } = useParams();
  return <Navigate to={pagesHref(id, `issue=${ruleId}`)} replace />;
}

function NotFound() {
  return <PageError kind="not-found" title="That page does not exist" message="The address may be mistyped, or from an older version of the dashboard." />;
}
