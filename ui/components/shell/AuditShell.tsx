/**
 * What stands around every screen: nothing on most, and on the screens of an
 * audit its menu, at the left or, under 900px, in one row above.
 *
 * It is around the router's screens and not in them, so the menu stays while a
 * screen changes. It reads the audit from the address; a screen tells it, with
 * `useAuditMenu`, that there is such an audit, once it has read it. Until then
 * the room is kept and the menu is not drawn: an id nobody knows has none.
 */

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { AuditSummaryDto, MenuCounts } from '../../../electron/shared/ipc-types.js';
import { getReads } from '../../lib/api-client.js';
import { formatDate } from '../../lib/format.js';
import { overviewAddress } from '../../lib/site-reports.js';
import { Caret } from '../Caret.js';
import { Menu, type MenuItem } from '../Menu.js';
import { AuditMenu, auditAddress, sameView, viewLabel, type AuditView } from './AuditMenu.js';
import './shell.css';

/** What a screen knows of its audit */
export interface ShownAudit {
  auditId: string;
  /** Undefined while it is read */
  domain: string | undefined;
  /** The screen, where the address does not say it */
  current?: AuditView | null;
  crawl?: boolean;
}

type Known = ShownAudit & { domain: string };

const ShellContext = createContext<(shown: Known) => void>(() => {});

/** Said by every screen of an audit: whose audit it is, so its menu can be drawn */
export function useAuditMenu({ auditId, domain, current = null, crawl = true }: ShownAudit): void {
  const show = useContext(ShellContext);
  useLayoutEffect(() => {
    if (domain !== undefined) show({ auditId, domain, current, crawl });
  }, [show, auditId, domain, current, crawl]);
}

/** As many as the lists of the comparison offer */
const AUDITS_LISTED = 200;
/** A list longer than this has a field to look through it */
const LONG_LIST = 12;

export function AuditShell({ children }: { children: ReactNode }) {
  const location = useLocation();
  const { pathname, search } = location;
  const address = auditAddress(pathname);
  const auditId = address?.auditId ?? null;
  const [shown, setShown] = useState<Known | null>(null);
  const [audits, setAudits] = useState<AuditSummaryDto[]>([]);
  const [counts, setCounts] = useState<MenuCounts | null>(null);

  // One that is chosen in the menu is known before its screen has read it
  const own = audits.find((audit) => audit.auditId === auditId);
  const said = shown?.auditId === auditId ? shown : null;
  const domain = own?.domain ?? said?.domain;
  const status = own?.status;

  // Asked for again with every screen: another audit of the site may have come in. A menu without them still leads everywhere.
  useEffect(() => {
    if (!said) return;
    let left = false;
    getReads()
      .listAudits({ domain: said.domain, status: 'all', limit: AUDITS_LISTED })
      .then((found) => !left && setAudits(found))
      .catch(() => {});
    return () => {
      left = true;
    };
  }, [said]);

  // After the audit itself, so the screen does not wait for the numbers beside it. Those of a run that is on would be old at once.
  useEffect(() => {
    if (!auditId || !status || status === 'running') return;
    let left = false;
    getReads()
      .getMenuCounts(auditId)
      .then((found) => !left && setCounts(found))
      .catch(() => {});
    return () => {
      left = true;
    };
  }, [auditId, status]);

  const params = new URLSearchParams(search);
  const { section, against } = overviewAddress(params);
  const view = address?.view ?? said?.current ?? null;
  return (
    <ShellContext.Provider value={setShown}>
      <div className={address ? 'audit-shell' : 'plain-shell'}>
        {auditId && domain !== undefined && (
          <Rail domain={domain} audit={own} audits={audits} view={view} place={`${pathname}${search}`}>
            {(onPick) => (
              <AuditMenu
                auditId={auditId}
                current={view}
                crawl={own?.crawl ?? said?.crawl}
                counts={counts?.auditId === auditId ? counts : null}
                section={section}
                against={against ?? undefined}
                onPick={onPick}
              />
            )}
          </Rail>
        )}
        {children}
      </div>
    </ShellContext.Provider>
  );
}

function Rail({ domain, audit, audits, view, place, children }: { domain: string; audit: AuditSummaryDto | undefined; audits: readonly AuditSummaryDto[]; view: AuditView | null; /** The address: another one closes the menu */ place: string; children: (onPick: () => void) => ReactNode }) {
  // Only under 900px does it open and close; above, the menu is always there (shell.css)
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    button.current?.focus();
  }, []);
  // Another place closes it
  useEffect(() => setOpen(false), [place]);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // The list of audits in it closes first
    if (event.key === 'Escape' && open && !event.currentTarget.querySelector('[aria-haspopup="menu"][aria-expanded="true"]')) close();
  };
  return (
    <aside className="audit-rail" data-open={open || undefined} onKeyDown={onKeyDown}>
      <button ref={button} type="button" className="audit-bar" aria-expanded={open} aria-controls="audit-rail-body" onClick={() => setOpen((old) => !old)}>
        <span className="audit-bar-site">{domain}</span> <span className="font-semibold">{viewLabel(view)}</span>
        <Caret />
      </button>
      <div id="audit-rail-body" className="audit-rail-body">
        <SiteAudits domain={domain} audit={audit} audits={audits} view={view} />
        {children(open ? close : () => {})}
      </div>
    </aside>
  );
}

/** The site and the time of this audit, which open the list of its audits */
function SiteAudits({ domain, audit, audits, view }: { domain: string; audit: AuditSummaryDto | undefined; audits: readonly AuditSummaryDto[]; view: AuditView | null }) {
  const navigate = useNavigate();
  const times = audits.map(({ startedAt }) => startedAt);
  const items: MenuItem[] = [
    { label: 'All audits of this site', onSelect: () => void navigate(`/?domain=${encodeURIComponent(domain)}`) },
    ...audits.map((one): MenuItem => ({
      id: one.auditId,
      label: formatDate(one.startedAt, times),
      hint: `${one.status === 'running' ? 'running' : (one.overallScore ?? '–')}${one.crawl ? '' : ' · one page'}`,
      checked: one.auditId === audit?.auditId,
      onSelect: () => {
        if (one.auditId !== audit?.auditId) void navigate(sameView(view, one.auditId, one.crawl));
      },
    })),
  ];
  const when = audit && formatDate(audit.startedAt, times);
  return (
    <Menu
      // It begins with what is written on it, so that it can be called by that
      label={`${domain} ${when ?? 'Audits'}: audits of this site`}
      className="audit-site"
      align="left"
      items={items}
      filter={items.length > LONG_LIST ? 'Find an audit' : undefined}
      button={
        <>
          <span className="audit-site-name">{domain}</span>{' '}
          <span className="audit-site-time figure">
            {when ?? 'Audits'}
            <Caret />
          </span>
        </>
      }
    />
  );
}
