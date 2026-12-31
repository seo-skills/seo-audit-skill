/**
 * The images, scripts and stylesheets the pages use. Every number leads to the
 * files it counts: it is read with the conditions the list runs for the same
 * filter.
 */
import { bytesText } from '../../../shared/bytes.js';
import type { FileKind } from '../../../types.js';
import { MAX_COUNTED_BYTES, notAskedNotes, uncountedNote } from '../../../site/file-words.js';
import { fileConditions, filesLeftOut, filesNotAsked, filesUncounted, getFilesState, wasRendered } from '../files.js';
import { FILE_KINDS, type FileQuery } from '../files-model.js';
import { extend } from '../page-explorer.js';
import type { ReportTarget, ReportTone } from '../site-reports-model.js';
import type { BarDraft, ChartDraft, FigureDraft, ReportSource, SectionDraft } from './draft.js';

const KIND_WORDS: Record<FileKind, string> = { image: 'Images', script: 'Scripts', style: 'Stylesheets' };

const KB = 1024;
type Range = [label: string, from: number, to: number | null];
const SIZES: readonly Range[] = [
  ['Under 10 KB', 0, 10 * KB - 1],
  ['10–50 KB', 10 * KB, 50 * KB - 1],
  ['50–100 KB', 50 * KB, 100 * KB - 1],
  ['100–200 KB', 100 * KB, 200 * KB - 1],
  ['200–500 KB', 200 * KB, 500 * KB - 1],
  ['500 KB–1 MB', 500 * KB, 1024 * KB - 1],
  ['1 MB or more', 1024 * KB, null],
];
const PAGE_RANGES: readonly Range[] = [
  ['1 page', 1, 1],
  ['2–10 pages', 2, 10],
  ['11–100 pages', 11, 100],
  ['101–1,000 pages', 101, 1000],
  ['More than 1,000 pages', 1001, null],
];
const STATUSES: ReadonlyArray<[status: string, label: string, tone?: ReportTone]> = [
  ['2xx', 'Loads (2xx)'],
  ['3xx', 'Redirect without an end (3xx)'],
  ['4xx', 'Client error (4xx)', 'fail'],
  ['5xx', 'Server error (5xx)', 'fail'],
  ['none', 'No answer, or not asked'],
];

const targetOf = (query: FileQuery): ReportTarget => ({ view: 'files', query: query as Record<string, string> });

/** One audit's files, counted by the filter that lists the same ones */
class Counts {
  constructor(private readonly source: ReportSource) {
    extend(source.db);
  }

  private read<T>(select: string, query: FileQuery, rest = ''): T[] {
    const params: Record<string, unknown> = { audit: this.source.auditId };
    const where = fileConditions(query, params).join(' AND ');
    return this.source.db.prepare(`SELECT ${select} FROM audit_files f WHERE ${where} ${rest}`).all(params) as T[];
  }

  files(query: FileQuery): number {
    return this.read<{ files: number }>('COUNT(*) AS files', query)[0]!.files;
  }

  /** Files by the value of an expression, most files first */
  by(expression: string): Array<{ value: string | null; files: number }> {
    return this.read(`${expression} AS value, COUNT(*) AS files`, {}, 'GROUP BY 1 ORDER BY files DESC, value');
  }

  bySize(): Array<{ url: string; bytes: number; atLeast: number | null }> {
    return this.read('f.url, f.bytes, f.bytes_at_least AS atLeast', { bytes: '0-' }, 'ORDER BY f.bytes DESC, f.url');
  }

  bar(id: string, label: string, query: FileQuery, tone?: ReportTone): BarDraft {
    return { id, label, ...(tone && { tone }), value: this.files(query), target: targetOf(query) };
  }

  ranges(name: 'bytes' | 'pages', ranges: readonly Range[], query: FileQuery = {}): BarDraft[] {
    return ranges.map(([label, from, to]) => {
      const range = `${from}-${to ?? ''}`;
      return this.bar(range, label, { ...query, [name]: range });
    });
  }
}

export function filesSection(source: ReportSource): SectionDraft {
  const { db, auditId } = source;
  const state = getFilesState(db, auditId);
  const settled = state === 'complete';
  const listed = settled || state === 'partial';
  const counts = new Counts(source);

  const figure = (id: string, label: string, query: FileQuery, more: Pick<FigureDraft, 'tone' | 'hint'> = {}): FigureDraft => ({
    id, label, unit: 'files', ...more,
    // What came of a file is known at the end of a crawl
    value: ('check' in query ? settled : listed) ? counts.files(query) : null,
    target: targetOf(query),
  });
  const figures = [
    figure('files', 'Files', {}, { hint: 'Distinct images, scripts and stylesheets the pages use, on this site or another' }),
    ...FILE_KINDS.map((kind) => figure(`${kind}s`, KIND_WORDS[kind], { kind })),
    figure('broken', 'Broken', { check: 'broken' }, { tone: 'fail', hint: 'Not there, a server error, or a host that does not exist' }),
    figure('redirected', 'Redirected', { check: 'redirect' }, { hint: 'Used under an address that redirects to the file' }),
    figure('unverified', 'Asked, no answer', { check: 'unverified' }, { hint: 'Refused, told to come back later, silent, or not finished' }),
    figure('not-checked', 'Not asked', { check: 'not-checked' }, { hint: 'No request was made; the list says why for each' }),
    figure('own', 'On this site', { scope: 'own' }),
  ];
  if (!listed) {
    return { figures, charts: [], notes: ['The files of this audit were not stored: it is from before SEOmator kept them, or its pages could not be written while it ran. Audit the site again to see them.'] };
  }

  const leftOut = filesLeftOut(db, auditId);
  const notes = [
    !settled && 'This crawl did not finish: the files of the pages it stored are counted, and what came of each is not known.',
    !wasRendered(db, auditId) && 'No browser loaded these pages: files that only a script or a stylesheet asks for, such as background images, are not among them.',
    ...notAskedNotes(filesNotAsked(db, auditId)),
    uncountedNote(filesUncounted(db, auditId)),
    leftOut > 0 && `${leftOut.toLocaleString('en-US')} more files of other sites, asked for by scripts, were too many to list.`,
  ];
  const total = counts.files({});
  if (total === 0) return { figures, charts: [], notes };

  const sized = counts.bySize();
  const largest = source.ranked(sized);
  const cut = sized.filter(({ atLeast }) => atLeast === 1).length;
  const hosts = counts.by('url_host(f.url)');
  const served = source.ranked(hosts);
  return {
    figures,
    notes,
    charts: [
      settled && statusChart(counts, total),
      ...FILE_KINDS.map((kind) => sizeChart(counts, kind)),
      {
        id: 'format',
        title: 'Files by format',
        hint: "What the server says a file is, else its address's ending",
        unit: 'files',
        kind: 'parts',
        of: total,
        bars: counts.by('f.format').map(({ value }) => counts.bar(value ?? 'none', value?.toUpperCase() ?? 'Not known', { format: value ?? 'none' })),
      },
      { id: 'use', title: 'Files by the pages that use them', unit: 'files', kind: 'buckets', of: total, bars: counts.ranges('pages', PAGE_RANGES) },
      sized.length > 0 && {
        id: 'largest',
        title: 'Largest files',
        hint: `By size after decompression${cut > 0 ? `. ${cut.toLocaleString('en-US')} at ${bytesText(MAX_COUNTED_BYTES)} ${cut === 1 ? 'is' : 'are'} at least that large: reading stops there` : ''}`,
        unit: 'bytes',
        kind: 'ranking',
        of: sized.length,
        more: largest.more,
        // One whose size was not known is not one of 0 bytes
        absentUnknown: true,
        bars: largest.rows.map(({ url, bytes, atLeast }) => ({ id: url, label: url, ...(atLeast && { atLeast: true as const }), value: bytes, target: targetOf({ file: url }) })),
      },
      {
        id: 'hosts',
        title: 'Hosts that serve the files',
        unit: 'files',
        kind: 'ranking',
        of: total,
        more: served.more,
        bars: served.rows.map(({ value, files }) => ({ id: value!, label: value!, value: files, target: targetOf({ host: value! }) })),
      },
    ],
  };
}

/** Statuses, with the files of each kind beside them */
function statusChart(counts: Counts, total: number): ChartDraft {
  const bars = (query: FileQuery) => STATUSES.map(([status, label, tone]) => ({ ...counts.bar(status, label, { ...query, status }, tone), rare: true }));
  return {
    id: 'status',
    title: 'Files by status',
    hint: 'After redirects',
    unit: 'files',
    kind: 'parts',
    of: total,
    bars: bars({}),
    rows: FILE_KINDS.map((kind) => ({ id: kind, label: KIND_WORDS[kind], of: counts.files({ kind }), bars: bars({ kind }) })),
  };
}

function sizeChart(counts: Counts, kind: FileKind): ChartDraft | null {
  const known = counts.files({ kind, bytes: '0-' });
  if (known === 0) return null;
  const unknown = counts.files({ kind, bytes: 'none' });
  return {
    id: `size-${kind}`,
    title: `${KIND_WORDS[kind]} by size`,
    hint: `${kind === 'image' ? 'The size of each file' : 'After decompression'}.${unknown > 0 ? ` ${unknown.toLocaleString('en-US')} without a known size ${unknown === 1 ? 'is' : 'are'} left out.` : ''}`,
    unit: 'files',
    kind: 'buckets',
    of: known,
    bars: counts.ranges('bytes', SIZES, { kind }),
  };
}
