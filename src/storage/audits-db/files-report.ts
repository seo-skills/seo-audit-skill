/**
 * The "Images, scripts and styles" section of an audit's reports. Every number
 * leads to the files it counts: the list with the same filter has as many rows.
 */
import type Database from 'better-sqlite3';
import type { FileKind } from '../../types.js';
import { fileConditions, filesLeftOut, getFilesState, wasRendered } from './files.js';
import { FILE_KINDS, type FileQuery } from './files-model.js';
import { extend } from './page-explorer.js';
import { REPORT_SECTIONS, type ReportBar, type ReportChart, type ReportFigure, type ReportSection, type ReportTone } from './site-reports-model.js';

const KIND_WORDS: Record<FileKind, string> = { image: 'Images', script: 'Scripts', style: 'Stylesheets' };

const KB = 1024;
const SIZES: ReadonlyArray<[label: string, from: number, to: number | null]> = [
  ['Under 10 KB', 0, 10 * KB - 1],
  ['10–50 KB', 10 * KB, 50 * KB - 1],
  ['50–100 KB', 50 * KB, 100 * KB - 1],
  ['100–200 KB', 100 * KB, 200 * KB - 1],
  ['200–500 KB', 200 * KB, 500 * KB - 1],
  ['500 KB–1 MB', 500 * KB, 1024 * KB - 1],
  ['1 MB or more', 1024 * KB, null],
];
const PAGE_RANGES: ReadonlyArray<[label: string, from: number, to: number | null]> = [
  ['1 page', 1, 1],
  ['2–10 pages', 2, 10],
  ['11–100 pages', 11, 100],
  ['101–1,000 pages', 101, 1000],
  ['More than 1,000 pages', 1001, null],
];

const query = (filters: FileQuery): { view: 'files'; query: Record<string, string> } => ({ view: 'files', query: filters as Record<string, string> });

/** One audit's file counts, each by the filter that lists the same files */
class Counts {
  constructor(
    private readonly db: Database.Database,
    private readonly auditId: number
  ) {
    extend(db);
  }

  files(filters: FileQuery): number {
    const params: Record<string, unknown> = { audit: this.auditId };
    const where = fileConditions(filters, params).join(' AND ');
    return this.db.prepare(`SELECT COUNT(*) FROM audit_files f WHERE ${where}`).pluck().get(params) as number;
  }

  /** Files by the value of an expression, most files first */
  by(expression: string): Array<{ value: string | number | null; files: number }> {
    return this.db.prepare(`SELECT ${expression} AS value, COUNT(*) AS files FROM audit_files f WHERE f.audit_id = ? GROUP BY 1 ORDER BY files DESC, value`).all(this.auditId) as Array<{
      value: string | number | null;
      files: number;
    }>;
  }

  sizeKnown(filters: FileQuery): Array<{ url: string; bytes: number }> {
    const params: Record<string, unknown> = { audit: this.auditId };
    const where = fileConditions(filters, params).join(' AND ');
    return this.db.prepare(`SELECT f.url, f.bytes FROM audit_files f WHERE ${where} AND f.bytes IS NOT NULL ORDER BY f.bytes DESC, f.url`).all(params) as Array<{ url: string; bytes: number }>;
  }
}

/**
 * The section of one audit
 *
 * @param auditId - `audits.id`
 * @param options.previousId - `audits.id` of the audit compared with
 * @param options.top - Rows of a ranking. Default 10.
 */
export function filesReport(db: Database.Database, auditId: number, options: { previousId?: number | null; top?: number } = {}): ReportSection {
  const section: ReportSection = { id: 'files', title: REPORT_SECTIONS.files, figures: [], charts: [], notes: [] };
  const state = getFilesState(db, auditId);
  const settled = state === 'complete';
  const listed = settled || state === 'partial';
  const now = new Counts(db, auditId);
  const { previousId, top = 10 } = options;
  const before = previousId != null && getFilesState(db, previousId) === 'complete' ? new Counts(db, previousId) : null;

  const figure = (id: string, label: string, filters: FileQuery, tone: ReportTone = 'neutral', hint?: string): ReportFigure => {
    // What came of a file is known at the end of a crawl
    const known = 'check' in filters ? settled : listed;
    const value = known ? now.files(filters) : null;
    return { id, label, unit: 'files', value, previous: value === null ? null : (before?.files(filters) ?? null), tone: value ? tone : 'neutral', ...(hint && { hint }), target: known ? query(filters) : null };
  };
  section.figures = [
    figure('files', 'Files', {}, 'neutral', 'Distinct images, scripts and stylesheets the pages use, on this site or another'),
    ...FILE_KINDS.map((kind) => figure(`${kind}s`, KIND_WORDS[kind], { kind })),
    figure('broken', 'Broken', { check: 'broken' }, 'fail', 'Answered 404, 410 or a server error, or on a host that does not exist'),
    figure('redirected', 'Redirected', { check: 'redirect' }, 'neutral', 'Used under an address that redirects to the file'),
    figure('not-checked', 'Not checked', { check: 'not-checked' }),
    figure('own', 'On this site', { scope: 'own' }),
  ];

  if (!listed) {
    section.notes.push('The files of this audit were not stored: it is from an older version, or its pages could not be written while it ran. Audit the site again to see them.');
    return section;
  }
  if (!settled) section.notes.push('This crawl did not finish: the files of the pages it stored are counted, and what came of each is not known.');
  if (!wasRendered(db, auditId)) section.notes.push('No browser loaded these pages: files that only a script or a stylesheet asks for, such as background images, are not among them.');
  const leftOut = filesLeftOut(db, auditId);
  if (leftOut > 0) section.notes.push(`${leftOut.toLocaleString('en-US')} more files of other sites, asked for by scripts, were too many to list.`);
  const total = now.files({});
  if (total === 0) return section;

  const bar = (id: string, label: string, value: number, filters: FileQuery, tone: ReportTone = 'neutral'): ReportBar => ({
    id, label, value, previous: before?.files(filters) ?? null, tone: value > 0 ? tone : 'neutral', target: query(filters),
  });
  const ranges = (name: 'bytes' | 'pages', of: typeof SIZES, filters: FileQuery): ReportBar[] =>
    of.map(([label, from, to]) => {
      const own: FileQuery = { ...filters, [name]: `${from}-${to ?? ''}` };
      return bar(`${from}-${to ?? ''}`, label, now.files(own), own);
    });

  if (settled) section.charts.push(statusChart(now, bar, total));
  for (const kind of FILE_KINDS) {
    const all = now.files({ kind });
    const unknown = now.files({ kind, bytes: 'none' });
    if (all === unknown) continue;
    section.charts.push({
      id: `size-${kind}`,
      title: `${KIND_WORDS[kind]} by size`,
      hint: `${kind === 'image' ? 'The size of each file' : 'After decompression'}.${unknown > 0 ? ` ${unknown.toLocaleString('en-US')} without a known size ${unknown === 1 ? 'is' : 'are'} left out.` : ''}`,
      unit: 'files',
      kind: 'buckets',
      total: all - unknown,
      bars: ranges('bytes', SIZES, { kind }),
    });
  }
  const formats = now.by('f.format');
  section.charts.push(
    {
      id: 'format',
      title: 'Files by format',
      hint: "What the server says a file is, else its address's ending",
      unit: 'files',
      kind: 'parts',
      total,
      bars: formats.map(({ value, files }) => bar(value === null ? 'none' : String(value), value === null ? 'Not known' : String(value).toUpperCase(), files, { format: value === null ? 'none' : String(value) })),
    },
    { id: 'use', title: 'Files by the pages that use them', unit: 'files', kind: 'buckets', total, bars: ranges('pages', PAGE_RANGES, {}) }
  );

  const sized = now.sizeKnown({});
  if (sized.length > 0) {
    section.charts.push({
      id: 'largest',
      title: 'Largest files',
      hint: 'By size after decompression',
      unit: 'bytes',
      kind: 'ranking',
      total: sized.length,
      more: Math.max(0, sized.length - top),
      bars: sized.slice(0, top).map(({ url, bytes }) => ({ id: url, label: url, value: bytes, previous: null, tone: 'neutral', target: query({ file: url }) })),
    });
  }
  const hosts = now.by('url_host(f.url)');
  section.charts.push({
    id: 'hosts',
    title: 'Hosts that serve the files',
    unit: 'files',
    kind: 'ranking',
    total,
    more: Math.max(0, hosts.length - top),
    bars: hosts.slice(0, top).map(({ value, files }) => bar(String(value), String(value), files, { host: String(value) })),
  });
  return section;
}

type Bar = (id: string, label: string, value: number, filters: FileQuery, tone?: ReportTone) => ReportBar;

/** Statuses, with the files of each kind beside them */
function statusChart(now: Counts, bar: Bar, total: number): ReportChart {
  const classes = [
    ['2xx', 'Loads (2xx)'],
    ['3xx', 'Redirect without an end (3xx)'],
    ['4xx', 'Client error (4xx)'],
    ['5xx', 'Server error (5xx)'],
    ['none', 'No answer, or not asked'],
  ] as const;
  const bars = (filters: FileQuery) => classes.map(([status, label]) => bar(status, label, now.files({ ...filters, status }), { ...filters, status }, status === '5xx' ? 'fail' : status === '4xx' ? 'warn' : 'neutral'));
  const all = bars({});
  const shown = new Set(all.filter(({ value }) => value > 0).map(({ id }) => id));
  const used = (list: ReportBar[]) => list.filter(({ id }) => shown.has(id));
  return {
    id: 'status',
    title: 'Files by status',
    hint: 'After redirects',
    unit: 'files',
    kind: 'parts',
    total,
    bars: used(all),
    rows: FILE_KINDS.map((kind) => ({ id: kind, label: KIND_WORDS[kind], total: now.files({ kind }), bars: used(bars({ kind })) })).filter((row) => row.total > 0),
  };
}
