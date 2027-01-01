/**
 * How a section of the reports is written down before it is counted.
 *
 * A number of pages is given as the filters of the page list that show those
 * pages. `settle` counts them all in one reading, with the conditions the list
 * itself runs, and the same filters become the number's target: the two cannot
 * disagree.
 */
import type Database from 'better-sqlite3';
import { countEach, hasPageRows, knownFields, valuesOf } from '../page-explorer.js';
import { hasRuleCounts } from '../page-store.js';
import type { ReportBar, ReportChart, ReportFigure, ReportSection, ReportSectionId, ReportTarget, ReportTone, ReportUnit } from '../site-reports-model.js';
import { REPORT_SECTIONS } from '../site-reports-model.js';

/** Pages that match every filter, or a number worked out another way */
type Count = { filters: readonly string[] } | { value: number | null; target?: ReportTarget | null };
type Known = { filters: readonly string[] } | { value: number; target?: ReportTarget | null };

export type FigureDraft = {
  id: string;
  label: string;
  unit?: ReportUnit;
  tone?: ReportTone;
  hint?: string;
  /** The checks it is counted from: an audit that measured others has another number, not an earlier one */
  checks?: readonly string[];
} & Count;
export type BarDraft = {
  id: string;
  label: string;
  tone?: ReportTone;
  total?: number;
  atLeast?: true;
  /** Left out when it is 0: what hardly any audit has, there so that the parts add up */
  rare?: boolean;
} & Known;

export interface ChartDraft {
  id: string;
  title: string;
  hint?: string;
  unit?: ReportUnit;
  kind: ReportChart['kind'];
  /** The pages it is about, or how many of anything else */
  of: readonly string[] | number;
  bars: readonly BarDraft[];
  rows?: ReadonlyArray<{ id: string; label: string; of: readonly string[] | number; bars: readonly BarDraft[] }>;
  more?: number;
  /** A bar the other audit does not have is not known there; otherwise it is 0 */
  absentUnknown?: true;
  /** A bar for parts an audit may not tell apart: "At least one", where another has one and several */
  lump?: { bar: string; parts: readonly string[] };
}

export interface SectionDraft {
  figures: readonly FigureDraft[];
  /** Null and false for a chart the audit has nothing for */
  charts: ReadonlyArray<ChartDraft | null | false>;
  notes?: ReadonlyArray<string | null | false>;
}

/** Figures and charts before they are held against another audit's */
type SettledFigure = ReportFigure & Pick<FigureDraft, 'checks'>;
export type SettledChart = ReportChart & Pick<ChartDraft, 'absentUnknown' | 'lump'>;
export type SettledSection = Omit<ReportSection, 'figures' | 'charts'> & { figures: SettledFigure[]; charts: SettledChart[] };

/** A check of the audit, with the pages it said something on */
export interface RuleCount {
  ruleId: string;
  name: string;
  advisory: boolean;
  /** Pages it took a reading on */
  checked: number;
  passed: number;
  failed: number;
}

/** What the sections read an audit through */
export class ReportSource {
  /** False for an audit that kept only the results of its checks */
  readonly hasPages: boolean;
  private known = new Map<string, boolean>();
  private ruleCounts: Map<string, RuleCount> | undefined;

  constructor(
    readonly db: Database.Database,
    /** `audits.id` */
    readonly auditId: number,
    /** Rows of a ranking */
    readonly top: number
  ) {
    this.hasPages = hasPageRows(db, auditId);
  }

  /** Whether any page has a value for a field: where none has, it was not stored */
  has(name: string): boolean {
    if (!this.known.has(name)) this.readKnown([name]);
    return this.known.get(name)!;
  }

  /** The same for several, in one reading */
  readKnown(names: readonly string[]): void {
    const found = this.hasPages ? knownFields(this.db, this.auditId, names) : new Set<string>();
    for (const name of names) this.known.set(name, found.has(name));
  }

  count(...lists: ReadonlyArray<readonly string[]>): number[] {
    return countEach(this.db, this.auditId, lists);
  }

  values(name: string, filters: readonly string[]): Array<{ value: string | number; count: number }> {
    return this.hasPages ? valuesOf(this.db, this.auditId, name, filters) : [];
  }

  /** The checks the audit ran, by id */
  get rules(): ReadonlyMap<string, RuleCount> {
    if (!this.ruleCounts) {
      // Without rows of its own a check is counted from a list no page filter reads
      const rows = hasRuleCounts(this.db, this.auditId)
        ? (this.db
            .prepare(
              `SELECT rule_id AS ruleId, rule_name AS name, advisory, pass_pages + warn_pages + fail_pages AS checked, pass_pages AS passed, fail_pages AS failed
               FROM audit_rules WHERE audit_id = ? ORDER BY position, id`
            )
            .all(this.auditId) as Array<Omit<RuleCount, 'advisory'> & { advisory: number }>)
        : [];
      this.ruleCounts = new Map(rows.map((row) => [row.ruleId, { ...row, advisory: row.advisory === 1 }]));
    }
    return this.ruleCounts;
  }

  /** The first rows of a ranking, and how many are left out */
  ranked<T>(rows: readonly T[]): { rows: T[]; more: number } {
    return { rows: rows.slice(0, this.top), more: Math.max(0, rows.length - this.top) };
  }
}

/** A section to count, or one that has its numbers already */
export type SectionReader = (source: ReportSource) => SectionDraft | ReportSection;

/** The numbers of a section */
export function readSection(source: ReportSource, id: ReportSectionId, reader: SectionReader): SettledSection {
  const answer = reader(source);
  return 'title' in answer ? answer : settle(source, id, answer);
}

const NO_PAGES = 'This audit has no list of its pages, so their numbers are not known.';

/** Count what a section names */
function settle(source: ReportSource, id: ReportSectionId, draft: SectionDraft): SettledSection {
  const lists: Array<readonly string[]> = [];
  /** Asked for first, read once all are known */
  const place = (count: Count | readonly string[] | number): (() => number | null) => {
    if (typeof count === 'number') return () => count;
    const filters = Array.isArray(count) ? (count as readonly string[]) : 'filters' in count ? count.filters : null;
    if (!filters) return () => (count as { value: number | null }).value;
    const at = lists.push(filters) - 1;
    return () => counts[at] ?? null;
  };
  const targetOf = (count: Count): ReportTarget | null => ('filters' in count ? { view: 'pages', filters: [...count.filters] } : (count.target ?? null));
  const barOf = (bar: BarDraft) => {
    const value = place(bar);
    return (): ReportBar => ({ id: bar.id, label: bar.label, value: value()!, previous: null, tone: bar.tone ?? 'neutral', target: targetOf(bar), ...(bar.total !== undefined && { total: bar.total }), ...(bar.atLeast && { atLeast: true as const }) });
  };

  const figures = draft.figures.map((figure) => ({ figure, value: place(figure) }));
  const paged = ({ of, bars }: ChartDraft) => Array.isArray(of) || bars.some((bar) => 'filters' in bar);
  const charts = draft.charts
    .filter((chart): chart is ChartDraft => Boolean(chart) && (source.hasPages || !paged(chart as ChartDraft)))
    .map((chart) => ({
      chart,
      total: place(chart.of),
      bars: chart.bars.map(barOf),
      rows: chart.rows?.map((row) => ({ row, total: place(row.of), bars: row.bars.map(barOf) })),
    }));
  const counts: Array<number | null> = source.hasPages ? source.count(...lists) : [];
  const notes = (draft.notes ?? []).filter((note): note is string => Boolean(note));
  // A section with no number says why, also one that asked for none because there are no pages
  const unsaid = !source.hasPages && (figures.some(({ figure }) => 'filters' in figure) || (notes.length === 0 && figures.some(({ value }) => value() === null)));

  return {
    id,
    title: REPORT_SECTIONS[id],
    figures: figures.map(
      ({ figure, value }): SettledFigure => ({
        id: figure.id, label: figure.label, unit: figure.unit ?? 'pages', value: value(), previous: null, tone: figure.tone ?? 'neutral',
        ...(figure.hint && { hint: figure.hint }), target: value() === null ? null : targetOf(figure),
        ...(figure.checks && { checks: figure.checks }),
      })
    ),
    charts: charts.map(({ chart, total, bars, rows }): SettledChart => {
      const shown = bars.map((bar) => bar()).filter((bar, index) => bar.value > 0 || !chart.bars[index]!.rare);
      const ids = new Set(shown.map((bar) => bar.id));
      return {
        id: chart.id, title: chart.title, ...(chart.hint && { hint: chart.hint }), unit: chart.unit ?? 'pages', kind: chart.kind, total: total()!,
        ...(chart.more ? { more: chart.more } : {}),
        bars: shown,
        ...(rows && {
          rows: rows
            .map((row) => ({ id: row.row.id, label: row.row.label, total: row.total()!, bars: row.bars.map((bar) => bar()).filter((bar) => ids.has(bar.id)) }))
            .filter((row) => row.total > 0),
        }),
        ...(chart.absentUnknown && { absentUnknown: chart.absentUnknown }),
        ...(chart.lump && { lump: chart.lump }),
      };
    }),
    notes: unsaid ? [NO_PAGES, ...notes] : notes,
  };
}

const sameChecks = (now: readonly string[] = [], before: readonly string[] = []) => now.length === before.length && now.every((ruleId) => before.includes(ruleId));

/** The bars that cannot be held against each other, because one of the audits does not tell them apart */
function untold(now: SettledChart, before: SettledChart): ReadonlySet<string> {
  const lump = now.lump ?? before.lump;
  if (!lump) return new Set();
  const lumped = ({ bars }: SettledChart) => bars.some(({ id }) => id === lump.bar);
  const split = ({ bars }: SettledChart) => bars.some(({ id }) => lump.parts.includes(id));
  return new Set((lumped(now) || lumped(before)) && (split(now) || split(before)) ? [lump.bar, ...lump.parts] : []);
}

/** A section with the numbers of the same section of another audit beside its own */
export function compared(now: SettledSection, before: SettledSection | undefined): ReportSection {
  const figures = new Map(before?.figures.map((figure) => [figure.id, figure]));
  const charts = new Map(before?.charts.map((chart) => [chart.id, chart]));
  return {
    ...now,
    figures: now.figures.map(({ checks, ...figure }): ReportFigure => {
      const earlier = figures.get(figure.id);
      return { ...figure, previous: earlier && sameChecks(checks, earlier.checks) ? earlier.value : null };
    }),
    charts: now.charts.map((settled): ReportChart => {
      const { absentUnknown, lump: _, ...chart } = settled;
      const other = charts.get(chart.id);
      if (!other) return chart;
      const apart = untold(settled, other);
      // A coverage bar that is not there was not measured; a part that is not there is 0
      const absent = absentUnknown || chart.kind === 'coverage' ? null : 0;
      const against = (bars: readonly ReportBar[], earlier: readonly ReportBar[] | undefined): ReportBar[] => {
        const values = new Map(earlier?.map((bar) => [bar.id, bar.value]));
        return bars.map((bar) => ({ ...bar, previous: apart.has(bar.id) ? null : (values.get(bar.id) ?? absent) }));
      };
      // A part only the other audit had is gone, which is worth a line; a place in a ranking is not, nor what was not measured this time
      const has = new Set(chart.bars.map((bar) => bar.id));
      const gone = chart.kind === 'ranking' || absent === null ? [] : other.bars.filter((bar) => !has.has(bar.id) && !apart.has(bar.id) && bar.value > 0).map((bar): ReportBar => ({ ...bar, value: 0 }));
      const rows = new Map(other.rows?.map((row) => [row.id, row.bars]));
      return {
        ...chart,
        bars: against([...chart.bars, ...gone], other.bars),
        ...(chart.rows && { rows: chart.rows.map((row) => ({ ...row, bars: against([...row.bars, ...gone.map((bar) => ({ ...bar, target: null }))], rows.get(row.id)) })) }),
      };
    }),
  };
}
