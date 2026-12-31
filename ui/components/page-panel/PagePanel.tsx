/**
 * One page of an audit, in a panel over the list it was opened from. The list
 * stays as it was behind it: on a wide window beside the panel and still in
 * use, under 768px, or with the panel expanded, covered and out of reach.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, type LinkProps } from 'react-router-dom';
import { getHost, getReads } from '../../lib/api-client.js';
import { formatDate, safeHref } from '../../lib/format.js';
import { pageHref } from '../../lib/page-links.js';
import { SECTIONS, checkOfList, type SectionId } from '../../lib/panel-address.js';
import { readableUrl } from '../../lib/url-display.js';
import { usePageRead, type PageRead } from '../../lib/usePageRead.js';
import type { PageContentsDto, PageDetailDto, PageSchemaDto, PageHistoryRow } from '../../../electron/shared/ipc-types.js';
import type { PageComparison } from '../../../src/storage/audits-db/crawl-diff-model.js';
import { StatusShape } from '../Status.js';
import { UrlEnds, UrlWords } from '../UrlText.js';
import { count } from '../compare/words.js';
import { Changes, changeCount, type AuditPair } from './Changes.js';
import { Images, StructuredData } from './Contents.js';
import { History } from './History.js';
import { Issues, groupIssues } from './Issues.js';
import { Links, listedLinks, type LinkTotals } from './Links.js';
import { Measurements } from './Measurements.js';
import { Overview } from './Overview.js';
import { worstShape } from './SchemaTree.js';
import { passCovered } from './covered.js';
import { SourceSlot } from './SourceSlot.js';
import { Block, LINK, Sentence, Tally, named, pending } from './parts.js';
import './panel.css';
import { PanelContext, PanelListContext, neighboursIn, usePanel, type Neighbours, type Panel, type PanelList } from './usePanel.js';

const EXPANDED = 'seomator-page-panel-expanded';
const NARROW = '(max-width: 767px)';

/** `children` is the screen with the list; its list is made known with `usePanelList` */
export function PanelHost({
  auditId,
  against,
  back,
  sectionFirst = 'overview',
  check,
  children,
}: {
  auditId: string;
  /** The audit this screen compares with; without it, the panel finds the last one that has the page */
  against?: string;
  /** Names the list, for the way back to it */
  back: string;
  /** What a page opens at when neither the address nor the list says */
  sectionFirst?: SectionId;
  /** The check the whole list is about, where its address does not say so: a page opens at its result, and so does the next */
  check?: string;
  children: ReactNode;
}) {
  const panel = usePanel();
  const [list, setList] = useState<PanelList | null>(null);
  const url = panel.address?.url ?? null;

  // Closed: the row it was opened from has the focus again, wherever the reader went from there
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (url === null && last.current !== null) {
      const row = [...document.querySelectorAll<HTMLElement>('[data-page]')].find((one) => one.dataset.page === last.current);
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      // A page that is not on this part of the list has no row: the screen's own name is next best to nothing
      const name = document.querySelector<HTMLElement>('#screen h1');
      if (!row && name && document.activeElement === document.body) {
        name.tabIndex = -1;
        name.focus({ preventScroll: true });
      }
    }
    last.current = url;
  }, [url]);

  return (
    <PanelListContext.Provider value={setList}>
      {children}
      {panel.address && <PagePanel panel={panel} auditId={auditId} against={against} back={back} sectionFirst={sectionFirst} ofList={check} list={list} />}
    </PanelListContext.Provider>
  );
}

function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const follow = () => setOn(media.matches);
    follow();
    media.addEventListener('change', follow);
    return () => media.removeEventListener('change', follow);
  }, [query]);
  return on;
}

function useExpanded(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(EXPANDED) === '1';
    } catch {
      return false;
    }
  });
  const set = useCallback((next: boolean) => {
    setOn(next);
    try {
      if (next) localStorage.setItem(EXPANDED, '1');
      else localStorage.removeItem(EXPANDED);
    } catch {
      // Not remembered; it still changes now
    }
  }, []);
  return [on, set];
}

/** What is before and after the page in the list, across its slices */
function useNeighbours(list: PanelList | null, url: string): Neighbours | null {
  const near = list && neighboursIn(list, url);
  const asked = usePageRead(list && !near ? `${list.key} ${url}` : null, async () => list!.place(url));
  return near ?? asked.data ?? null;
}

/**
 * The two audits to compare the page in: the one asked for, the one this
 * screen compares with, or the last one before this that has the page.
 */
export function auditPair(auditId: string, history: readonly PageHistoryRow[], asked: string | null | undefined, against: string | undefined): AuditPair | null {
  const started = (id: string) => history.find((row) => row.auditId === id)?.startedAt ?? null;
  const own = started(auditId);
  const older = history.filter((row) => row.auditId !== auditId && own !== null && row.startedAt < own);
  const other = asked || against || (older.find((row) => row.page) ?? older[0])?.auditId;
  if (!other || other === auditId) return null;
  const at = started(other);
  const [before, after] = own !== null && at !== null && at > own ? [auditId, other] : [other, auditId];
  return { before, after, other, dates: { before: started(before), after: started(after) } };
}

/** What Source sets this page against: what was asked for, else the last audit before that still has its HTML; null for this one alone */
export function sourceAgainst(auditId: string, detail: PageDetailDto | null, asked: string | null | undefined, against: string | undefined): string | null {
  if (asked !== undefined) return asked;
  const rows = detail?.history ?? [];
  const own = rows.find((row) => row.auditId === auditId)?.startedAt;
  const stored = rows.filter((row) => row.auditId !== auditId && row.html && own !== undefined && row.startedAt < own);
  const found = (against && stored.find((row) => row.auditId === against)?.auditId) || stored[0]?.auditId;
  if (found) return found;
  // With no earlier audit that has the page, the viewer says so and shows it alone
  const before = rows.filter((row) => own !== undefined && row.startedAt < own);
  return before.length > 0 && before.every((row) => row.page === null) ? before[0]!.auditId : null;
}

type PageLinks = { stored: boolean; in: LinkTotals | null; out: LinkTotals | null };

function PagePanel({ panel, auditId, against, back, sectionFirst, ofList, list }: { /** `check` of the host */ ofList?: string; panel: Panel; auditId: string; against?: string; back: string; sectionFirst: SectionId; list: PanelList | null }) {
  const { url, against: asked, source } = panel.address!;
  const page = `${auditId} ${url}`;
  const detail = usePageRead<PageDetailDto>(page, () => getReads().getPageDetail(auditId, url));
  const known = detail.data;
  // The page itself first; what the list of sections counts follows, one read at a time
  const links = usePageRead<PageLinks>(known ? page : null, async () => {
    const [to, from] = await Promise.all((['in', 'out'] as const).map((direction) => getReads().listLinks(auditId, url, { direction, limit: 1 })));
    return { stored: to?.stored ?? false, in: to?.counts ?? null, out: from?.crawled ? from.counts : null };
  });
  const contents = usePageRead<PageContentsDto>(known && !links.loading ? page : null, () => getReads().getPageContents(auditId, url));
  const pair = auditPair(auditId, known?.history ?? [], asked, against);
  const comparison = usePageRead<PageComparison>(
    pair && known !== undefined && (known === null || !contents.loading) ? `${pair.after} ${pair.before} ${url}` : null,
    () => getReads().comparePage(pair!.after, pair!.before, url)
  );
  const check = panel.address!.check ?? ofList ?? checkOfList(panel.params);
  const checkHere = check && known?.issues.some((issue) => issue.ruleId === check) ? check : null;
  const section = panel.address!.section ?? (known === null && pair ? 'changes' : checkHere && sectionFirst === 'overview' ? 'issues' : sectionFirst);
  const schema = usePageRead<PageSchemaDto>(known && contents.data?.structured.total ? page : null, () => getReads().getPageSchema(auditId, url));
  const neighbours = useNeighbours(list, url);
  const step = (to: string, by: number) => panel.open(to, { step: true, ...(neighbours?.position != null && list && { from: Math.floor((neighbours.position + by) / list.perPage) * list.perPage }) });

  return (
    <PanelContext.Provider value={panel}>
      <PanelFrame
        panel={panel}
        back={back}
        url={url}
        detail={known ?? null}
        neighbours={neighbours}
        onStep={step}
        rail={<Rail panel={panel} section={section} detail={known} links={links} contents={contents} schema={schema} comparison={comparison} pair={pair} />}
        section={section}
      >
        {(expanded) => (
          <PanelSection
            {...{ panel, auditId, url, section, detail, links, contents, schema, comparison, pair, check: checkHere, expanded }}
            source={{ view: source, against: sourceAgainst(auditId, known ?? null, asked, against) }}
          />
        )}
      </PanelFrame>
    </PanelContext.Provider>
  );
}

export function PanelSection({
  panel,
  auditId,
  url,
  section,
  detail,
  links,
  contents,
  schema,
  comparison,
  pair,
  check,
  source,
  expanded,
}: {
  panel: Panel;
  auditId: string;
  url: string;
  section: SectionId;
  detail: PageRead<PageDetailDto>;
  links: PageRead<PageLinks>;
  contents: PageRead<PageContentsDto>;
  schema: PageRead<PageSchemaDto>;
  comparison: PageRead<PageComparison>;
  pair: AuditPair | null;
  check: string | null;
  source: { view: 'text' | 'html' | 'rendered'; against: string | null };
  expanded: boolean;
}) {
  const waiting = pending(detail, 'The page');
  if (waiting) {
    return detail.stale ? <Sentence>This page is from before the server was restarted. Reload it to go on.</Sentence> : <>{waiting}</>;
  }
  const { data } = detail;
  if (!data) {
    return (
      <>
        <Block title="Not in this audit">
          <Sentence>
            This audit did not request <UrlWords url={url} />, or is not stored any more. A crawl leaves out what its page limit, robots.txt or its exclude patterns stop it from reaching; audit the site again to try the address once more.
            {pair && (
              <>
                {' '}
                <Link className={LINK} to={pageHref(pair.other, url)}>
                  Look for it in the other audit
                </Link>
              </>
            )}
          </Sentence>
        </Block>
        {pair && <Changes read={comparison} pair={pair} history={[]} panel={panel} />}
      </>
    );
  }
  switch (section) {
    case 'overview':
      return <Overview detail={data} panel={panel} comparison={comparison} pair={pair} linksIn={links.data?.in ?? null} linksStored={links.data === undefined && !links.error ? undefined : (links.data?.stored ?? false)} />;
    case 'issues':
      return <Issues detail={data} check={check} />;
    case 'changes':
      return <Changes read={comparison} pair={pair} history={data.history} panel={panel} />;
    case 'links-in':
    case 'links-out':
      return <Links auditId={auditId} url={data.url} direction={section === 'links-in' ? 'in' : 'out'} panel={panel} page={data.page} />;
    case 'images':
      return <Images read={contents} page={data.page} audit={data.audit} />;
    case 'structured-data':
      return <StructuredData read={contents} schema={schema} audit={data.audit} />;
    case 'measurements':
      return <Measurements numbers={data.numbers} state={data.page?.state ?? null} />;
    case 'source':
      return <SourceSlot panel={panel} auditId={auditId} url={data.url} compareAuditId={source.against} view={source.view} expanded={expanded} />;
    case 'history':
      return <History detail={data} panel={panel} />;
  }
}

/** The number beside each section; none where nothing is counted, or it is not known */
export function sectionCounts(
  detail: PageDetailDto | null | undefined,
  links: PageLinks | null | undefined,
  contents: PageContentsDto | null | undefined,
  comparison: PageComparison | null | undefined
): Partial<Record<SectionId, number>> {
  const { fails, warns } = groupIssues(detail?.issues ?? []);
  return {
    ...(detail && { issues: fails.length + warns.length, history: detail.history.filter((row) => row.page).length }),
    ...(detail?.page && { measurements: detail.numbers.length }),
    // A page only one of the audits has did not change: there is nothing to count
    ...(comparison?.presence === 'both' && { changes: changeCount(comparison) }),
    ...(links?.in && { 'links-in': listedLinks(links.in) }),
    ...(links?.out && { 'links-out': listedLinks(links.out) }),
    ...(contents?.stored && { images: contents.images.total, 'structured-data': contents.structured.total }),
  };
}

/** Sections read from the page's stored HTML; without it they have nothing to show */
const FROM_HTML: ReadonlySet<SectionId> = new Set(['images', 'structured-data', 'source']);

function Rail({ panel, section, detail, links, contents, schema, comparison, pair }: { schema: PageRead<PageSchemaDto>; panel: Panel; section: SectionId; detail: PageDetailDto | null | undefined; links: PageRead<PageLinks>; contents: PageRead<PageContentsDto>; comparison: PageRead<PageComparison>; pair: AuditPair | null }) {
  const counts = sectionCounts(detail, links.data, contents.data, pair ? comparison.data : null);
  const advisory = groupIssues(detail?.issues ?? []).advisory.length;
  const wrong = schema.data ? worstShape(schema.data) : null;
  const rail = useRef<HTMLElement>(null);
  useEffect(() => {
    // On a narrow screen the list runs sideways, and the current one can be out of it
    const [bar, current] = [rail.current, rail.current?.querySelector<HTMLElement>('[aria-current]')];
    if (bar && current && bar.scrollWidth > bar.clientWidth) bar.scrollTo({ left: current.offsetLeft - 24, behavior: 'instant' });
    // The counts arrive later, and make it wider
  }, [section, Object.keys(counts).length]);
  // A page this audit does not have has nothing but what became of it
  const shown = detail === null ? SECTIONS.filter(({ id }) => id === 'changes' && pair) : SECTIONS;
  if (shown.length === 0) return null;
  return (
    <nav ref={rail} className="panel-rail" aria-label="About this page">
      {shown.map(({ id, label, ...rest }) => (
        <Link key={id} {...(panel.at({ section: id }) as LinkProps)} aria-current={id === section ? 'true' : undefined} className={`panel-tab ${'group' in rest ? 'panel-group' : ''}`}>
          <span>{label}</span>
          {FROM_HTML.has(id) && contents.data?.stored === false && (
            <span title="The HTML of this page is not stored">
              <StatusShape status="not-measured" />
              <span className="sr-only">: the page&rsquo;s HTML is not stored</span>
            </span>
          )}
          {id === 'structured-data' && wrong && (
            <span className="ml-auto flex" title={wrong === 'fail' ? 'Has errors' : 'Has warnings'}>
              <StatusShape status={wrong} />
              <span className="sr-only">{wrong === 'fail' ? 'has errors, ' : 'has warnings, '}</span>
            </span>
          )}
          {counts[id] !== undefined && <Tally scored={counts[id]} advisory={id === 'issues' ? advisory : 0} />}
        </Link>
      ))}
    </nav>
  );
}

const Icon = ({ path }: { path: string }) => (
  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={path} />
  </svg>
);

/** Whether Escape belongs to something else that is open: a menu, a field with text in it, the find bar */
export function escapeIsTaken(target: EventTarget | null): boolean {
  if (document.querySelector('[aria-haspopup][aria-expanded="true"]')) return true;
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest('.find-bar')) return true;
  return target instanceof HTMLInputElement && target.closest('[type=search], [role=search]') !== null && target.value !== '';
}

function PanelFrame({
  panel,
  back,
  url,
  detail,
  neighbours,
  onStep,
  rail,
  section,
  children,
}: {
  panel: Panel;
  back: string;
  url: string;
  detail: PageDetailDto | null;
  neighbours: Neighbours | null;
  onStep: (url: string, by: 1 | -1) => void;
  rail: ReactNode;
  section: SectionId;
  children: (expanded: boolean) => ReactNode;
}) {
  const narrow = useMedia(NARROW);
  const [expanded, setExpanded] = useExpanded();
  const covers = narrow || expanded;
  const root = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Beside the screen and not in it, so the screen can be put out of reach while the panel covers it
  const [host, setHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setHost(document.getElementById('main')), []);

  useEffect(() => {
    if (!host || !covers) return;
    const behind = new Set<Element>();
    const shut = () => {
      for (const one of document.querySelectorAll(`#screen, .audit-rail${narrow ? ', .toolbar, .skip-link' : ''}`)) {
        behind.add(one);
        if (!one.hasAttribute('inert')) one.setAttribute('inert', '');
      }
    };
    shut();
    // Opened by its address, the panel is there before the sidebar has what it shows
    const later = new MutationObserver(shut);
    later.observe(document.body, { childList: true, subtree: true });
    document.documentElement.style.overflow = 'hidden';
    return () => {
      later.disconnect();
      for (const one of behind) one.removeAttribute('inert');
      document.documentElement.style.overflow = '';
    };
  }, [host, covers, narrow]);

  // Beside the list the panel lies over its right part, which Tab passes over
  useEffect(() => (host && !covers && root.current ? passCovered(root.current) : undefined), [host, covers]);

  // Opened, or another page: focus is on what it is, unless the reader is already at the panel's controls
  useEffect(() => {
    if (host && !root.current?.contains(document.activeElement)) heading.current?.focus({ preventScroll: true });
  }, [host, url]);

  const { close } = panel;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !escapeIsTaken(event.target)) close();
    };
    // Before a menu's own listener, which closes the menu this looks for
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close]);

  if (!host) return null;
  return createPortal(
    <div ref={root} role="dialog" aria-modal={narrow || undefined} aria-labelledby="panel-title" className="page-panel" data-expanded={expanded || undefined} data-find-root="">
      <PanelHeader {...{ url, detail, back, neighbours, onStep, narrow, expanded, heading }} onExpand={() => setExpanded(!expanded)} onClose={close} />
      <div className="panel-body">
        {rail}
        <div key={`${url} ${section}`} className="panel-content" data-section={section} tabIndex={section === 'source' ? undefined : 0} role="region" aria-label={SECTIONS.find(({ id }) => id === section)!.label}>
          {children(covers)}
        </div>
      </div>
    </div>,
    host
  );
}

export function PanelHeader({
  url,
  detail,
  back,
  neighbours,
  onStep,
  narrow = false,
  expanded,
  onExpand,
  onClose,
  heading,
}: {
  url: string;
  detail: PageDetailDto | null;
  back: string;
  neighbours: Neighbours | null;
  onStep: (url: string, by: 1 | -1) => void;
  narrow?: boolean;
  expanded: boolean;
  onExpand: () => void;
  onClose: () => void;
  heading?: React.Ref<HTMLHeadingElement>;
}) {
  const page = detail?.page ?? null;
  const status = page?.firstStatus || page?.statusCode || null;
  const redirected = page !== null && page.redirects > 0 && (page.state === 'audited' || page.state === 'redirect');
  const title = page?.title || readableUrl(url);
  const place = neighbours?.position != null ? `${count(neighbours.position + 1)} of ${count(neighbours.total)}` : null;
  const stepButton = (to: string | null | undefined, by: 1 | -1, label: string, children: ReactNode, className: string) => (
    <button
      type="button"
      className={`btn ${className}`}
      // Not `disabled`, which would drop the focus of a reader going through the pages with it
      aria-disabled={!to || undefined}
      aria-label={label}
      title={(to && readableUrl(to)) ?? (neighbours && neighbours.position === null ? 'This page is not in the list behind the panel' : `There is no ${by > 0 ? 'next' : 'previous'} page in this list`)}
      onClick={() => to && onStep(to, by)}
    >
      {children}
    </button>
  );
  return (
    <header className="panel-header">
      {expanded && !narrow && (
        <button type="button" className="btn" onClick={onClose}>
          ← {back}
        </button>
      )}
      <div className="panel-title">
        <h2 id="panel-title" ref={heading} tabIndex={-1} className="text-base leading-[22px] font-semibold truncate" title={title}>
          {title}
        </h2>
        <p className="dotted figure text-xs leading-5 text-[var(--color-text-secondary)]">
          <span>
            <span>
              <a href={safeHref(url)} target="_blank" rel="noopener noreferrer" title={`Open ${url}`} className="flex min-w-0 underline underline-offset-[3px]">
                <UrlEnds url={url} /> <span aria-hidden="true">&nbsp;↗</span>
              </a>
            </span>
            {page && <span style={status !== null && status >= 400 ? { color: 'var(--color-fail)' } : undefined}>{status ?? 'no answer'}</span>}
            {page && <span>{redirected ? 'redirects' : named('indexability', page.indexability).toLowerCase()}</span>}
            {detail && <span>audited {formatDate(detail.audit.startedAt, detail.history.map((row) => row.startedAt))}</span>}
          </span>
        </p>
      </div>
      <div className="panel-actions">
        {place && <span className="figure text-xs text-[var(--color-text-muted)] whitespace-nowrap mr-1" aria-live="polite"><span className="sr-only">Page </span>{place}</span>}
        {stepButton(neighbours?.previous, -1, 'Previous page', <Icon path="M8 13V3M4 7l4-4 4 4" />, 'btn-icon')}
        {stepButton(neighbours?.next, 1, 'Next page', <><Icon path="M8 3v10M4 9l4 4 4-4" /><span className="panel-word">Next page</span></>, '')}
        <CopyAddress url={url} />
        {!narrow && (
          <button type="button" className="btn btn-icon" aria-pressed={expanded} aria-label="Expand to the whole window" title={expanded ? 'Shrink back beside the list' : 'Expand to the whole window'} onClick={onExpand}>
            <Icon path={expanded ? 'M13 7H9V3M3 9h4v4M9 7l4.5-4.5M7 9l-4.5 4.5' : 'M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5L9 7M2.5 13.5L7 9'} />
          </button>
        )}
        {(!expanded || narrow) && (
          <button type="button" className="btn btn-icon panel-close" aria-label={`Close, back to ${back.toLowerCase()}`} title="Close" onClick={onClose}>
            <Icon path="M3.5 3.5l9 9M12.5 3.5l-9 9" />
          </button>
        )}
      </div>
    </header>
  );
}

/** The dashboard's address of this view; the desktop app has no address to give, so there it is the page's own */
function CopyAddress({ url }: { url: string }) {
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    if (!said) return;
    const timer = window.setTimeout(() => setSaid(null), 1500);
    return () => window.clearTimeout(timer);
  }, [said]);
  const desktop = getHost() === 'electron';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(desktop ? url : window.location.href);
      setSaid('Copied');
    } catch {
      setSaid('Copy failed');
    }
  };
  return (
    <button type="button" className="btn" title={desktop ? "Copy the page's address" : 'Copy a link to this page, section and list'} onClick={() => void copy()}>
      <span aria-live="polite">{said ?? (desktop ? 'Copy URL' : 'Copy link')}</span>
    </button>
  );
}
