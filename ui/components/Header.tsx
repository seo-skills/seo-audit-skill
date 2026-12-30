/**
 * The window toolbar: brand, view switcher, audited URL, appearance toggle.
 *
 * Shaped after a macOS unified toolbar rather than a web navbar: a hairline
 * separator instead of a drop shadow, a segmented control for the view switch,
 * and left padding that clears the traffic lights. The desktop app has no
 * browser around it, so there it carries Back and Forward too.
 *
 * While a run is live, its segment counts it on every screen and leads to it.
 */

import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useTheme } from '../hooks/useTheme.js';
import { Logo, LogoMark } from './Logo.js';
import { getHost } from '../lib/api-client.js';
import { UpdateLine } from './UpdateLine.js';
import { runProgress } from '../lib/run-progress.js';
import { useAuditStore } from '../stores/audit-store.js';

interface HeaderProps {
  /** Whether this host can start an audit; the web build cannot until Phase 3 */
  canRunAudits: boolean;
}

export function Header({ canRunAudits }: HeaderProps) {
  const { theme, toggle } = useTheme();
  const { pathname } = useLocation();
  const desktop = getHost() === 'electron';
  const run = useAuditStore((state) => state.run);
  const running = run.status === 'running';
  const navigate = useNavigate();

  return (
    <header
      className={`toolbar drag-region fixed top-0 left-0 right-0 h-[var(--header-height)] z-50 flex items-center ${desktop ? 'pl-[var(--traffic-light-width)]' : 'pl-3'} pr-3 gap-3 max-[560px]:gap-2`}
    >
      {/* Brand. The lockup names the product, so no text beside it; its
          wordmark is painted in currentColor and follows the theme. */}
      <div className="flex items-center shrink-0" style={{ color: 'var(--color-text)' }}>
        {/* Without room for the wordmark, the emblem: a small desktop window zoomed in is 450px wide */}
        <Logo height={20} className={desktop ? 'max-[560px]:hidden!' : 'max-[440px]:hidden!'} />
        <LogoMark size={20} className={desktop ? 'min-[560px]:hidden!' : 'min-[440px]:hidden!'} />
      </div>

      {desktop && (
        <div className="no-drag flex shrink-0">
          <HistoryButton label="Back" onClick={() => navigate(-1)} path="M15 18l-6-6 6-6" />
          <HistoryButton label="Forward" onClick={() => navigate(1)} path="M9 18l6-6-6-6" />
        </div>
      )}

      {/* View switcher. Real links, so the browser's back button and
          Cmd-click behave the way the URL bar promises they will. */}
      <nav className="segmented no-drag shrink-0 ml-1" aria-label="View">
        <Segment to="/" label="History" active={pathname === '/'} />
        {canRunAudits && (
          <Segment
            to="/run"
            label={
              running ? (
                <>
                  <span className="run-dot" aria-hidden="true" />
                  <span>Running</span>
                  <span className="figure max-sm:sr-only">{runProgress(run).short}</span>
                </>
              ) : (
                'New audit'
              )
            }
            active={pathname === '/run'}
          />
        )}
      </nav>

      <div className="flex-1 min-w-0 lg:px-2 flex justify-end">
        <UpdateLine className="max-lg:hidden truncate" />
      </div>

      {/* What a screen adds to the toolbar; see ToolbarActions */}
      <div id={TOOLBAR_ACTIONS} className="no-drag shrink-0 empty:hidden" />

      {/* Appearance */}
      <button
        onClick={toggle}
        className="toolbar-button no-drag shrink-0"
        title={`Switch to ${theme === 'light' ? 'dark' : 'light'} appearance`}
        aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} appearance`}
      >
        {theme === 'light' ? <MoonIcon /> : <SunIcon />}
      </button>
    </header>
  );
}

const TOOLBAR_ACTIONS = 'toolbar-actions';

/** Puts a screen's own button in the toolbar, beside the appearance toggle, while that screen is open */
export function ToolbarActions({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById(TOOLBAR_ACTIONS)), []);
  return slot && createPortal(children, slot);
}

function Segment({ to, label, active }: { to: string; label: ReactNode; active: boolean }) {
  return (
    <NavLink
      to={to}
      aria-current={active ? 'page' : undefined}
      className={`segment gap-1.5 ${active ? 'segment-active' : ''}`}
    >
      {label}
    </NavLink>
  );
}

/**
 * Stroked 16px glyphs, drawn in currentColor.
 *
 * The toggle previously rendered the ☀/☾ text characters, which pick up the
 * emoji font and sit on the text baseline — the giveaway that a control was
 * typed rather than drawn.
 */
function MoonIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z" />
    </svg>
  );
}

function SunIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  );
}

function HistoryButton({ label, path, onClick }: { label: string; path: string; onClick: () => void }) {
  return (
    <button type="button" className="toolbar-button" aria-label={label} title={label} onClick={onClick}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={path} />
      </svg>
    </button>
  );
}
