/**
 * The page panel's half of an address. `page` opens it over the list the rest
 * of the address describes; these keys never collide with that list's own
 * (`view`, `f`, `q`, `cols`, `sort`, `from`, `kind`, `rule`, `all`, `urls`),
 * so a filter and an open page can change without touching each other.
 *
 * One name is shared: `check` is also what came of a link's check in the list of
 * all links. Its values are few and none of them is a rule's id, so the value
 * says whose it is, and over that list the panel writes its own as `at`.
 *
 * Pure: the panel, the links into it and the tests read an address the same way.
 */

import { LINK_CHECKS } from '../../src/storage/audits-db/links-model.js';

export const SECTIONS = [
  { id: 'overview', label: 'Overview' },
  { id: 'issues', label: 'Issues' },
  { id: 'changes', label: 'Changes' },
  { id: 'links-in', label: 'Links in', group: true },
  { id: 'links-out', label: 'Links out' },
  { id: 'images', label: 'Images' },
  { id: 'structured-data', label: 'Structured data' },
  { id: 'measurements', label: 'Measurements', group: true },
  { id: 'source', label: 'Source' },
  { id: 'history', label: 'History' },
] as const satisfies ReadonlyArray<{ id: string; label: string; /** A line stands above it */ group?: true }>;
export type SectionId = (typeof SECTIONS)[number]['id'];

export const SOURCE_VIEWS = ['text', 'html', 'rendered'] as const;
export type SourceView = (typeof SOURCE_VIEWS)[number];

export interface PanelAddress {
  url: string;
  /** Null when the address names none: the list decides (`defaultSection`) */
  section: SectionId | null;
  /** Another audit to compare with; null for none (`against=none`), undefined when the address does not say */
  against: string | null | undefined;
  source: SourceView;
  /** The check whose result is open */
  check: string | null;
}

/** Kept while moving through a list; the rest belongs to one page */
const OF_THE_READER = ['section', 'against', 'source', 'document', 'raw', 'find'];
const OF_ONE_PAGE = ['page', 'at'];
/** `check` as the list of all links has it, not the panel */
const ofLinks = (check: string | null): boolean => check !== null && ([...LINK_CHECKS, 'redirect'] as string[]).includes(check);

/** What opens the panel at a check's result, whichever list it is over */
export const atCheck = (params: URLSearchParams, ruleId: string): Record<string, string> => ({ [ofLinks(params.get('check')) ? 'at' : 'check']: ruleId });

/** The filters of the link lists: `l.q`, `l.check`, … */
export const LINK_PREFIX = 'l.';

const isPanelKey = (key: string, value: string): boolean => OF_THE_READER.includes(key) || OF_ONE_PAGE.includes(key) || key.startsWith(LINK_PREFIX) || (key === 'check' && !ofLinks(value));

/** Null when no page is open */
export function readPanel(params: URLSearchParams): PanelAddress | null {
  const url = params.get('page');
  if (!url) return null;
  const against = params.get('against');
  return {
    url,
    section: SECTIONS.find(({ id }) => id === params.get('section'))?.id ?? null,
    against: against === null ? undefined : against === 'none' ? null : against,
    source: SOURCE_VIEWS.find((view) => view === params.get('source')) ?? 'text',
    check: params.get('at') ?? (ofLinks(params.get('check')) ? null : params.get('check')),
  };
}

/** The address without the panel: the list as it is behind it */
export function withoutPanel(params: URLSearchParams): URLSearchParams {
  return new URLSearchParams([...params].filter(([key, value]) => !isPanelKey(key, value)));
}

/**
 * The address with this page open over the same list. Moving through the list
 * (`step`) keeps the section and what it is compared with, so one thing can be
 * read page after page; any other page opens afresh.
 */
export function withPage(params: URLSearchParams, url: string, { step = false, from }: { step?: boolean; /** The slice of the list the page is on */ from?: number } = {}): URLSearchParams {
  const next = withoutPanel(params);
  if (from !== undefined) {
    if (from > 0) next.set('from', String(from));
    else next.delete('from');
  }
  next.set('page', url);
  if (step) {
    for (const [key, value] of params) {
      if (OF_THE_READER.includes(key) || (key.startsWith(LINK_PREFIX) && key !== `${LINK_PREFIX}from`)) next.append(key, value);
    }
  }
  return next;
}

/** The check a list is filtered by, when it is one check: a page opened from its list opens at it */
export function checkOfList(params: URLSearchParams): string | null {
  const rules = params.getAll('f').flatMap((filter) => /^(?:issue|fail|warn|not_measured)=(.+)$/.exec(filter)?.[1]?.split(',') ?? []);
  const named = [...rules, ...(params.get('rule') ? [params.get('rule')!] : [])];
  return named.length === 1 ? named[0]! : null;
}

const query = (entries: Record<string, string | null | undefined>): string => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(entries)) if (value) search.set(key, value);
  return search.toString();
};

export const OLD_PAGE_VIEWS = ['page', 'html', 'diff', 'compared'] as const;

/**
 * Where an address from before the panel leads now: `/audits/:id/page`,
 * `…/page/html`, `…/page/diff` and `/compare/:id/:against/page`. Null when it
 * names no page.
 */
export function movedPageAddress(old: (typeof OLD_PAGE_VIEWS)[number], auditId: string, against: string | undefined, params: URLSearchParams): string | null {
  const page = params.get('url');
  if (!page) return null;
  const rendered = params.get('document') === 'rendered';
  const shared = { document: rendered ? 'rendered' : null, raw: params.get('raw'), find: params.get('q') };
  if (old === 'compared') {
    // It had the changes and the two texts on one screen; an address that chose a view of the texts was of those
    const texts = ['view', 'raw', 'document', 'q'].some((key) => params.has(key));
    return `/compare/${auditId}/${against}?${query({ page, section: texts ? 'source' : 'changes', ...(texts && { source: sourceOf(params.get('view') ?? 'text', rendered), ...shared }) })}`;
  }
  const list = `/audits/${auditId}/pages`;
  if (old === 'page') return `${list}?${query({ page })}`;
  if (old === 'html') {
    return `${list}?${query({ page, section: 'source', against: 'none', source: sourceOf(params.get('view') ?? 'html', rendered), ...shared })}`;
  }
  return `${list}?${query({ page, section: 'source', against: params.get('against'), source: sourceOf(params.get('view') ?? 'text', rendered), ...shared })}`;
}

/** "Rendered" is a view of its own, of the DOM's HTML; its text is the text view of that document */
const sourceOf = (view: string, rendered: boolean): SourceView => (view === 'text' ? 'text' : rendered ? 'rendered' : 'html');
