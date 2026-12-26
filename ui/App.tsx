/**
 * The app shell.
 *
 * One React app, two hosts. Electron loads it from `file://`, where only a
 * hash router works; `seomator serve` serves it over HTTP, where real paths
 * are what a user expects to be able to bookmark and share.
 */

import { HashRouter, BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Header } from './components/Header.js';
import { JumpLink } from './components/JumpLink.js';
import { PageError } from './components/PageError.js';
import { RouteEffects } from './lib/navigation.js';
import { HomePage } from './pages/HomePage.js';
import { AuditDetailPage } from './pages/AuditDetailPage.js';
import { ComparePage } from './pages/ComparePage.js';
import { ComparedPagePage } from './pages/ComparedPagePage.js';
import { PagesPage } from './pages/PagesPage.js';
import { PageDetailPage } from './pages/PageDetailPage.js';
import { PageDiffPage } from './pages/PageDiffPage.js';
import { StoredHtmlPage } from './pages/StoredHtmlPage.js';
import { RunPage } from './pages/RunPage.js';
import { getHost } from './lib/api-client.js';
import { useRunFeed } from './hooks/useAudit.js';
import { FindBar } from './components/FindBar.js';
import { MenuCommands } from './components/MenuCommands.js';

export function App() {
  const host = getHost();
  useRunFeed();
  const Router = host === 'electron' ? HashRouter : BrowserRouter;

  return (
    <Router>
      <RouteEffects />
      {host === 'electron' && <MenuCommands />}
      <JumpLink to="main" className="skip-link">
        Skip to content
      </JumpLink>
      <Header canRunAudits />
      <main id="main" className="pt-[var(--header-height)]">
        <Routes>
          <Route path="/" element={<HomePage />} />
          {/* The old two-tab shell linked here; keep the URL working. */}
          <Route path="/history" element={<Navigate to="/" replace />} />
          <Route path="/audits/:id" element={<AuditDetailPage />} />
          <Route path="/audits/:id/pages" element={<PagesPage />} />
          <Route path="/audits/:id/page" element={<PageDetailPage />} />
          <Route path="/audits/:id/page/html" element={<StoredHtmlPage />} />
          <Route path="/audits/:id/page/diff" element={<PageDiffPage />} />
          <Route path="/compare/:id" element={<ComparePage />} />
          <Route path="/compare/:id/:against" element={<ComparePage />} />
          <Route path="/compare/:id/:against/page" element={<ComparedPagePage />} />
          <Route path="/run" element={<RunPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      {host === 'electron' && <FindBar />}
    </Router>
  );
}

function NotFound() {
  return <PageError kind="not-found" title="That page does not exist" message="The address may be mistyped, or from an older version of the dashboard." />;
}
