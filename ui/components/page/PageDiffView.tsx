/** One page in two audits, for the screens that compare: the source viewer, with its settings in the address */

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { getReads } from '../../lib/api-client.js';
import { pageHtmlHref } from '../../lib/page-links.js';
import { PREVIOUS_CRAWL, PageSource } from '../source/PageSource.js';
import { sourceQuery, useSourceAddress } from '../source/useSourceAddress.js';
import type { PageVersion } from '../../../electron/shared/ipc-types.js';

export function PageDiffView({
  url,
  auditId,
  against,
  onAgainst,
}: {
  url: string;
  auditId: string;
  /** Default: the last crawl before this one that has the page's HTML */
  against?: string;
  /** Another stored version was chosen; `newer` when it is from after this audit */
  onAgainst: (version: PageVersion, newer: boolean) => void;
}) {
  const navigate = useNavigate();
  const { view, settings, set } = useSourceAddress('text');
  const compare = async (chosen: string) => {
    const status = await getReads().getHtmlStatus({ auditId, url, ...(view === 'rendered' && { document: 'rendered' }) });
    const version = status?.versions?.find((one) => one.auditId === chosen);
    const own = status?.versions?.find((one) => one.auditId === auditId);
    if (version) onAgainst(version, version.startedAt > (own?.startedAt ?? ''));
  };
  return (
    <SourceBox>
      <PageSource
        auditId={auditId}
        url={url}
        compareAuditId={against ?? PREVIOUS_CRAWL}
        view={view}
        expanded
        settings={settings}
        onSettings={(next) => set({ settings: next })}
        onChange={(next) => {
          if (next.compareAuditId === null) navigate(`${pageHtmlHref(auditId, url)}${sourceQuery({ view: next.view, settings }, 'html')}`);
          else if (next.compareAuditId !== (against ?? PREVIOUS_CRAWL)) void compare(next.compareAuditId);
          else set({ view: next.view });
        }}
      />
    </SourceBox>
  );
}

/**
 * Gives the viewer the rest of the window, or nearly all of it where it stands
 * further down, so that it scrolls and not the screen around it
 */
export function SourceBox({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<string>();
  useLayoutEffect(() => {
    const fit = () => {
      if (!box.current) return;
      const top = Math.round(box.current.getBoundingClientRect().top + window.scrollY);
      setHeight(top < window.innerHeight * 0.45 ? `calc(100dvh - ${top + 16}px)` : undefined);
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  return (
    <div ref={box} className="border border-[var(--color-border)] min-h-[440px]" style={{ height: height ?? 'calc(100dvh - var(--header-height) - 32px)' }}>
      {children}
    </div>
  );
}

export function Caret() {
  return (
    <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
      <path d="M2 4l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}
