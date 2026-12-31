/** An audit's files as the screens say them: what the address asks for, the words, and the counts beside each filter */

import { countFiles, FILE_CHECKS, FILE_FILTERS, FILE_KINDS, FILE_SCOPES, FILE_SORTS, type FileCheckFilter, type FileQuery, type FileScope } from '../../src/storage/audits-db/files-model.js';
import { bytesText } from '../../src/shared/bytes.js';
import type { FileCell, FileKind, FileRow } from '../../electron/shared/ipc-types.js';
import type { ChartPart } from '../components/charts/index.js';
import type { StatusKind } from '../components/Status.js';
import { count } from '../components/compare/words.js';
import { readableUrl } from './url-display.js';

export const FILES_PER_PAGE = 50;
export const FILE_PAGES_SHOWN = 25;

export const FILE_KIND_WORDS: Record<FileKind, { one: string; many: string }> = {
  image: { one: 'Image', many: 'Images' },
  script: { one: 'Script', many: 'Scripts' },
  style: { one: 'Stylesheet', many: 'Stylesheets' },
};

export const FILE_CHECK_WORDS: Record<FileCheckFilter, { label: string; shape: StatusKind | null; hint: string }> = {
  ok: { label: 'Works', shape: 'pass', hint: 'It answered with the file' },
  broken: { label: 'Broken', shape: 'fail', hint: 'Not there, a server error, or a host that does not exist' },
  redirect: { label: 'Redirects', shape: null, hint: 'The address the pages use redirects; also counted under what the end of it answers' },
  unverified: { label: 'Asked, no answer', shape: 'not-measured', hint: 'The audit asked for it, and it refused, asked to wait, was silent or did not finish' },
  'not-checked': { label: 'Not asked', shape: 'not-measured', hint: 'The audit did not ask for it' },
};

const SCOPE_WORDS: Record<FileScope, string> = { own: 'This site', other: 'Other sites' };

/** What the address asks for, by the names of the API: a report's number links here with the filter it counted by */
export function filesAddress(params: URLSearchParams) {
  const query = Object.fromEntries(FILE_FILTERS.flatMap((name) => (params.get(name)?.trim() ? [[name, params.get(name)!.trim()]] : []))) as FileQuery;
  // A value that does not exist, from an old or a mistyped address, filters nothing
  if (query.kind && !FILE_KINDS.includes(query.kind)) delete query.kind;
  if (query.check && !FILE_CHECKS.includes(query.check)) delete query.check;
  if (query.scope && !FILE_SCOPES.includes(query.scope)) delete query.scope;
  const sort = params.get('sort');
  if (FILE_SORTS.some((name) => name === sort?.replace(/^-/, ''))) query.sort = sort as NonNullable<FileQuery['sort']>;
  return { query, offset: Math.max(0, Number.parseInt(params.get('from') ?? '0', 10) || 0), open: params.get('open') ?? query.file ?? null };
}

type Choice<T> = { value: T | null; label: string; files: number };
type Chosen = Pick<FileQuery, 'kind' | 'check' | 'scope'>;

/** Files of each kind under the other two choices; the first is of every kind */
export const kindChoices = (cells: readonly FileCell[], { check, scope }: Chosen): Array<Choice<FileKind>> => [
  { value: null, label: 'Every kind', files: countFiles(cells, { check, scope }) },
  ...FILE_KINDS.map((kind) => ({ value: kind, label: FILE_KIND_WORDS[kind].many, files: countFiles(cells, { kind, check, scope }) })),
];

/** What came of them. One that no file has is left out, unless it is the one chosen. */
export const checkChoices = (cells: readonly FileCell[], { kind, check, scope }: Chosen): Array<Choice<FileCheckFilter>> => [
  { value: null, label: 'Any answer', files: countFiles(cells, { kind, scope }) },
  ...FILE_CHECKS.map((one) => ({ value: one, label: FILE_CHECK_WORDS[one].label, files: countFiles(cells, { kind, check: one, scope }) })).filter(({ value, files }) => files > 0 || value === check),
];

/**
 * The files by what came of them, for the bar: each file is in one part, so
 * those that redirect, which are also counted at their end, have none. A part's
 * link keeps the kind and the place, which its number was counted under.
 */
export function checkParts(params: URLSearchParams, cells: readonly FileCell[], { kind, scope }: Chosen): ChartPart[] {
  return (['ok', 'not-checked', 'unverified', 'broken'] as const).flatMap((check) => {
    const files = countFiles(cells, { kind, check, scope });
    if (files === 0) return [];
    const next = new URLSearchParams(params);
    for (const name of [...FILE_FILTERS, 'from', 'open']) if (name !== 'kind' && name !== 'scope') next.delete(name);
    next.set('check', check);
    return [{ id: check, label: FILE_CHECK_WORDS[check].label, value: files, tone: check === 'broken' ? ('fail' as const) : ('neutral' as const), to: `?${next}` }];
  });
}

export const scopeChoices = (cells: readonly FileCell[], { kind, check }: Chosen): Array<Choice<FileScope>> => [
  { value: null, label: 'Any site', files: countFiles(cells, { kind, check }) },
  ...FILE_SCOPES.map((scope) => ({ value: scope, label: SCOPE_WORDS[scope], files: countFiles(cells, { kind, check, scope }) })),
];

const RANGE = /^(\d*)-(\d*)$/;

/** `10240-51199` as "10 KB–50 KB": a report's ranges end one byte before the next begins */
function sizeRange(range: string): string {
  if (range === 'none') return 'size not known';
  const [, from = '', to = ''] = RANGE.exec(range) ?? [];
  const end = to && bytesText(Number(to) % 1024 === 1023 ? Number(to) + 1 : Number(to));
  if (!to) return from ? `${bytesText(Number(from))} or more` : range;
  return Number(from) > 0 ? `${bytesText(Number(from))}–${end}` : `under ${end}`;
}

function pageRange(range: string): string {
  const [, from = '', to = ''] = RANGE.exec(range) ?? [];
  if (from && from === to) return `used on ${count(Number(from))} ${from === '1' ? 'page' : 'pages'}`;
  if (!to) return from ? `used on ${count(Number(from))} or more pages` : range;
  return `used on ${from ? `${count(Number(from))}–` : 'up to '}${count(Number(to))} pages`;
}

/** The filters that have no control of their own: a report's link sets them, and each can be taken off */
export function extraFilters({ file, status, format, host, bytes, pages }: FileQuery): Array<{ name: keyof FileQuery; label: string }> {
  const labels: Array<[keyof FileQuery, string | undefined]> = [
    ['file', file && readableUrl(file)],
    ['status', status && (status === 'none' ? 'no answer, or not asked' : `status ${status}`)],
    ['format', format && (format === 'none' ? 'format not known' : format.toUpperCase())],
    ['host', host && `on ${host}`],
    ['bytes', bytes && sizeRange(bytes)],
    ['pages', pages && pageRange(pages)],
  ];
  return labels.flatMap(([name, label]) => (label ? [{ name, label }] : []));
}

/** A file's size, and what is sent of it when the server packs it; null when neither is known */
export function sizeWords({ bytes, bytesAtLeast, transferBytes }: Pick<FileRow, 'bytes' | 'bytesAtLeast' | 'transferBytes'>): { size: string; note: string | null } | null {
  if (bytes === null) return transferBytes === null ? null : { size: bytesText(transferBytes), note: 'as sent' };
  if (bytesAtLeast) return { size: `at least ${bytesText(bytes)}`, note: null };
  // A few bytes of framing are no compression
  return { size: bytesText(bytes), note: transferBytes !== null && transferBytes < bytes * 0.95 ? `${bytesText(transferBytes)} sent` : null };
}
