/**
 * What an audit's files (images, scripts, stylesheets) can be asked, by name:
 * shared by the command, the API and the UI, so it imports nothing that needs
 * Node.
 */
import type { FileKind, FileSource, FileVerdict } from '../../types/files.js';
import { PageQueryError } from './page-explorer-model.js';
import { statusRange } from './links-model.js';

export const FILE_KINDS = ['image', 'script', 'style'] as const satisfies readonly FileKind[];
/** `redirect` is a file that redirects, whatever its end answers; the others are its {@link FileVerdict} */
export const FILE_CHECKS = ['ok', 'broken', 'redirect', 'unverified', 'not-checked'] as const;
/** `own` is on the audited site or a subdomain of it */
export const FILE_SCOPES = ['own', 'other'] as const;
export const FILE_SORTS = ['pages', 'bytes', 'status', 'url'] as const;

export type FileCheckFilter = (typeof FILE_CHECKS)[number];
export type FileScope = (typeof FILE_SCOPES)[number];
type Sort<T extends string> = T | `-${T}`;

export interface FileQuery {
  kind?: FileKind;
  check?: FileCheckFilter;
  scope?: FileScope;
  /** Text in its address, whatever its case or accents */
  search?: string;
  /** One file, by its whole address */
  file?: string;
  /** Status it answered, `404` or `4xx`; `none` for no answer, or not asked */
  status?: string;
  /** `jpeg`, `js`, …; `none` when it is not known */
  format?: string;
  /** Host with its port, as in the address */
  host?: string;
  /** Its size: `0-10239` or `1048576-`, both ends included; `none` when it is not known */
  bytes?: string;
  /** Pages that use it, `2-10` or `101-` */
  pages?: string;
  /** `-` in front sorts from the largest. What is not known comes last. Default `-pages`. */
  sort?: Sort<(typeof FILE_SORTS)[number]>;
  /** Slices the rows; negative means all of them. Default 100. */
  limit?: number;
  offset?: number;
  /** Pages listed with each file, in crawl order; negative means all. `pages` counts them all either way. Default 10. */
  uses?: number;
  usesOffset?: number;
}

export interface FileRow {
  /** As the pages ask for it, without its fragment */
  url: string;
  kind: FileKind;
  /** Where the first page that uses it names it; null in an audit stored before this was kept */
  source: FileSource | null;
  format: string | null;
  own: boolean;
  check: FileVerdict;
  /** After its redirects; null when it did not answer or was not asked */
  status: number | null;
  /** The file's size: of what a server compresses, the size after decompression. Null when not known. */
  bytes: number | null;
  /** The file is larger than `bytes`: reading stopped there, and its server states no size */
  bytesAtLeast: boolean;
  /** Bytes the server sends for it */
  transferBytes: number | null;
  redirectsTo: string | null;
  /** 0 without any; null when not known, as in a loop */
  redirects: number | null;
  redirectStatus: number | null;
  /** Why it is broken, unverified or not checked */
  reason: string | null;
  /** Pages that use it */
  pages: number;
  usedOn: Array<{ url: string; status: number | null }>;
}

/** Files of one sort, counted before any filter */
export interface FileCell {
  kind: FileKind;
  check: FileVerdict;
  redirected: boolean;
  own: boolean;
  files: number;
}

/** How many files of `cells` a choice of kind, check and scope leaves */
export function countFiles(cells: readonly FileCell[], { kind, check, scope }: Pick<FileQuery, 'kind' | 'check' | 'scope'>): number {
  return cells
    .filter((cell) => (!kind || cell.kind === kind) && (!check || (check === 'redirect' ? cell.redirected : cell.check === check)) && (!scope || cell.own === (scope === 'own')))
    .reduce((sum, { files }) => sum + files, 0);
}

/** A range as a filter writes it: `2-10`, `101-`, `-5` */
export function rangeOf(name: string, text: string): [from: number, to: number] {
  const match = /^(\d*)-(\d*)$/.exec(text.trim());
  const [from, to] = [Number(match?.[1] || 0), match?.[2] ? Number(match[2]) : Number.MAX_SAFE_INTEGER];
  if (!match || (!match[1] && !match[2]) || from > to) throw new PageQueryError(`"${text}" is not a range of ${name}.`, 'Write both ends, or one: 2-10, 101-.');
  return [from, to];
}

function oneOf(name: string, value: string | undefined, allowed: readonly string[]): void {
  if (value !== undefined && !allowed.includes(value)) throw new PageQueryError(`"${value}" is not a ${name}.`, `It takes ${allowed.join(', ')}.`);
}

/** @throws {PageQueryError} When the query names a value that does not exist */
export function checkFileQuery(query: FileQuery): void {
  oneOf('kind', query.kind, FILE_KINDS);
  oneOf('check', query.check, FILE_CHECKS);
  oneOf('scope', query.scope, FILE_SCOPES);
  oneOf('sort', query.sort, FILE_SORTS.flatMap((name) => [name, `-${name}`]));
  if (query.status && query.status !== 'none') statusRange(query.status);
  if (query.bytes && query.bytes !== 'none') rangeOf('bytes', query.bytes);
  if (query.pages) rangeOf('pages', query.pages);
}

/** Where a page names a file, in words */
export const FILE_SOURCES: Record<FileSource, string> = {
  img: 'an image tag',
  srcset: 'a size in srcset',
  poster: 'a video poster',
  input: 'an image button',
  svg: 'a drawing (svg)',
  noscript: 'the content without scripts (noscript)',
  script: 'a script tag',
  link: 'a stylesheet link',
  browser: 'a script or a stylesheet, seen by the browser',
};

/** What the filters of a list are called in an address and in the API: the same names everywhere */
export const FILE_FILTERS = ['kind', 'check', 'scope', 'search', 'file', 'status', 'format', 'host', 'bytes', 'pages'] as const satisfies ReadonlyArray<keyof FileQuery>;
