/** Duplicate groups as the screens say them: states in words, and the counts beside each filter */

import { DUPLICATE_KINDS, DUPLICATE_STATES } from '../../src/storage/audits-db/site-views-model.js';
import type { DuplicateGroup, DuplicateKind, DuplicateKindSummary, DuplicateMember, DuplicateState } from '../../electron/shared/ipc-types.js';
import type { ChartPart } from '../components/charts/index.js';
import type { StatusKind } from '../components/Status.js';
import { count } from '../components/compare/words.js';

/** "133 groups, 33 of them open", for the menu and the list alike */
export const groupsWords = (all: number, open: number): string => `${count(all)} ${all === 1 ? 'group' : 'groups'}, ${open === all ? (all === 1 ? 'open' : 'all open') : `${count(open)} of them open`}`;

export const GROUPS_PER_PAGE = 50;
export const MEMBERS_PER_PAGE = 25;

/** A group's state: only an open one is something to do, so only it has a colour */
export const STATE_WORDS: Record<DuplicateState, { label: string; shape: StatusKind; hint: string }> = {
  open: { label: 'Open', shape: 'warn', hint: DUPLICATE_STATES.open },
  canonicalised: { label: 'Settled by a canonical', shape: 'pass', hint: DUPLICATE_STATES.canonicalised },
  'not-competing': { label: 'Not competing', shape: 'pass', hint: DUPLICATE_STATES['not-competing'] },
  unknown: { label: 'Not known', shape: 'not-measured', hint: DUPLICATE_STATES.unknown },
};

export const KIND_LABELS = Object.fromEntries(DUPLICATE_KINDS.map(({ kind, label }) => [kind, label])) as Record<DuplicateKind, string>;

const isKind = (text: string | null): text is DuplicateKind => DUPLICATE_KINDS.some(({ kind }) => kind === text);
const isState = (text: string | null): text is DuplicateState => text !== null && Object.hasOwn(DUPLICATE_STATES, text);

/** What the address asks for: `kind`, `state`, `q`, `url` (the groups a page is in), `from`; `open` is the group opened in place */
export function duplicatesAddress(params: URLSearchParams) {
  const kind = params.get('kind');
  const state = params.get('state');
  const search = params.get('q')?.trim() || null;
  const url = params.get('url');
  const offset = Math.max(0, Number.parseInt(params.get('from') ?? '0', 10) || 0);
  return {
    kind: isKind(kind) ? kind : null,
    state: isState(state) ? state : null,
    search,
    url,
    offset,
    open: params.get('open'),
    query: { ...(isKind(kind) && { kinds: [kind] }), ...(isState(state) && { state }), ...(search && { search }), ...(url && { url }) },
  };
}

const groupsIn = (summary: DuplicateKindSummary, state: DuplicateState | null): number => (state ? summary.states[state] : summary.groups);

/** Groups of each kind in the state chosen; null for a kind this audit cannot tell. The first is of every kind. */
export function kindCounts(kinds: readonly DuplicateKindSummary[], state: DuplicateState | null): Array<{ kind: DuplicateKind | null; label: string; groups: number | null }> {
  return [
    { kind: null, label: 'Every kind', groups: kinds.reduce((sum, one) => sum + groupsIn(one, state), 0) },
    ...kinds.map((one) => ({ kind: one.kind, label: one.label, groups: one.unavailable ? null : groupsIn(one, state) })),
  ];
}

/** Groups in each state of the kind chosen. A state with none is left out, unless it is the one chosen. */
export function stateCounts(kinds: readonly DuplicateKindSummary[], kind: DuplicateKind | null, chosen: DuplicateState | null): Array<{ state: DuplicateState | null; label: string; groups: number }> {
  const of = kinds.filter((one) => kind === null || one.kind === kind);
  const sum = (state: DuplicateState | null) => of.reduce((total, one) => total + groupsIn(one, state), 0);
  return [
    { state: null, label: 'All', groups: sum(null) },
    ...(Object.keys(STATE_WORDS) as DuplicateState[]).map((state) => ({ state, label: STATE_WORDS[state].label, groups: sum(state) })).filter(({ state, groups }) => groups > 0 || state === chosen),
  ];
}

/** The groups of the kind chosen by their state, each a link to them. The counts are of the audit, so a search or a page asked about goes. */
export function stateParts(params: URLSearchParams, kinds: readonly DuplicateKindSummary[], kind: DuplicateKind | null): ChartPart[] {
  return stateCounts(kinds, kind, null).flatMap(({ state, label, groups }) => {
    if (state === null) return [];
    const next = new URLSearchParams(params);
    for (const key of ['q', 'url', 'from', 'open']) next.delete(key);
    next.set('state', state);
    return [{ id: state, label, value: groups, tone: state === 'open' ? ('warn' as const) : ('neutral' as const), to: `?${next}` }];
  });
}

/** Why a check's page count is higher than its groups' */
export function reportedNotes(kinds: readonly DuplicateKindSummary[]): string[] {
  return kinds
    .filter(({ reportedRedirects, reportedAlone }) => reportedRedirects + reportedAlone > 0)
    .map(({ ruleId, reportedRedirects, reportedAlone }) => {
      const parts = [
        reportedRedirects > 0 && `${count(reportedRedirects)} ${reportedRedirects === 1 ? 'URL that only redirects' : 'URLs that only redirect'}`,
        reportedAlone > 0 && `${count(reportedAlone)} ${reportedAlone === 1 ? 'page' : 'pages'} whose only double is such a URL`,
      ].filter(Boolean);
      return `${ruleId} also counts ${parts.join(', and ')}`;
    });
}

/** What the pages of a group have to say for themselves, in one line */
export function competingWords({ size, competing, state }: Pick<DuplicateGroup, 'size' | 'competing' | 'state'>): string | null {
  if (competing === null || state !== 'open') return null;
  return competing === size ? 'all can be indexed' : `${count(competing)} can be indexed`;
}

/** Why a page of a group does not compete with the others, or null when it does */
export const OUTSIDE_WORDS: Record<NonNullable<DuplicateMember['outside']>, string> = {
  canonicalised: 'names another page as canonical',
  noindex: 'noindex',
  blocked: 'blocked by robots.txt',
  paginated: 'a later page of a series',
};
