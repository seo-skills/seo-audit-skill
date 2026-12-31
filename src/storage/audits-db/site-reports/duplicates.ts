/** How many pages have content, a title, a description or an H1 of their own */
import { duplicateGroups, duplicateUniverse } from '../duplicate-groups.js';
import { DUPLICATE_KINDS, type DuplicateKind, type DuplicateState } from '../site-views-model.js';
import type { ReportTone } from '../site-reports-model.js';
import type { BarDraft, ChartDraft, ReportSource, SectionDraft } from './draft.js';

const STATES: Array<{ id: DuplicateState; label: string; tone?: ReportTone; rare?: true }> = [
  { id: 'open', label: 'Open: two or more can be indexed', tone: 'warn' },
  { id: 'canonicalised', label: 'Settled by a canonical' },
  { id: 'not-competing', label: 'At most one can be indexed', rare: true },
  { id: 'unknown', label: 'Not known which can be indexed', rare: true },
];

export function duplicatesSection(source: ReportSource): SectionDraft {
  const { kinds, groups } = duplicateGroups(source.db, source.auditId, { limit: -1, members: 0 });
  const universe = duplicateUniverse(source.db, source.auditId);
  const told = new Map(kinds.filter((kind) => kind.unavailable === null).map((kind) => [kind.kind, kind]));
  /** Pages in the groups of a kind, by the state of the group */
  const pages = new Map<string, number>();
  for (const { kind, state, size } of groups) pages.set(`${kind} ${state}`, (pages.get(`${kind} ${state}`) ?? 0) + size);
  const list = (kind: DuplicateKind, state?: DuplicateState) => ({ view: 'duplicates' as const, query: { kind, ...(state && { state }) } });

  const pageChart = ({ kind, label }: (typeof DUPLICATE_KINDS)[number]): ChartDraft | false => {
    if (!told.has(kind) || universe === null) return false;
    const without = universe.without[kind];
    const inGroups = told.get(kind)!.pages;
    return {
      id: `${kind}-pages`,
      title: label,
      hint: kind === 'near' ? 'HTML pages by how much of their text another page has too' : 'HTML pages, each address once',
      kind: 'parts',
      of: universe.pages,
      bars: [
        { id: 'unique', label: 'Unique', value: universe.pages - inGroups - without },
        // The list of duplicates counts groups, so a number of pages does not lead there
        ...STATES.map(({ id, ...state }): BarDraft => ({ id, ...state, value: pages.get(`${kind} ${id}`) ?? 0 })),
        { id: 'empty', label: kind === 'content' ? 'Too little text to compare' : 'Missing', value: without, rare: kind === 'near' },
      ],
    };
  };
  const tellable = DUPLICATE_KINDS.filter(({ kind }) => told.has(kind));
  return {
    figures: DUPLICATE_KINDS.map(({ kind, label }) => ({
      id: `${kind}-open`, label: `${label}, open`, unit: 'groups' as const, tone: 'warn' as const, value: told.get(kind)?.states.open ?? null, target: list(kind, 'open'),
    })),
    charts: [
      tellable.length > 0 && {
        id: 'groups',
        title: 'Groups of duplicates',
        hint: 'Similar content includes pages with the same content',
        unit: 'groups',
        kind: 'parts',
        of: tellable.reduce((sum, { kind }) => sum + told.get(kind)!.groups, 0),
        bars: STATES.map(({ id, ...state }): BarDraft => ({
          id, ...state, value: tellable.reduce((sum, { kind }) => sum + told.get(kind)!.states[id], 0), target: { view: 'duplicates', query: { state: id } },
        })),
        rows: tellable.map(({ kind, label }) => ({
          id: kind,
          label,
          of: told.get(kind)!.groups,
          bars: STATES.map(({ id, ...state }): BarDraft => ({ id, ...state, value: told.get(kind)!.states[id], target: list(kind, id) })),
        })),
      },
      ...DUPLICATE_KINDS.map(pageChart),
    ],
    notes: kinds.flatMap(({ label, unavailable }) => (unavailable === null ? [] : [`${label}: ${unavailable}`])),
  };
}
