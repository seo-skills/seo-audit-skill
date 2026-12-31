/**
 * An audit's page list: its columns, how filters are written, and the views
 * ready to pick.
 *
 * Pure, no database: imported by `ui/` as well as the CLI. The queries are in
 * `page-explorer.ts`.
 *
 * Field and view names are written by users, in commands and addresses. Add to
 * them freely; never rename one.
 */
import { COLUMN_METRICS, PAGE_METRICS, type MetricUnit } from '../../pages/page-metrics.js';
import { parseFolder } from './site-views-model.js';
import type { Indexability, PageState, RenderState } from '../../site/page-record.js';
import type { HtmlCompression } from '../../pages/page-says.js';

export type PageFieldType = 'text' | 'number' | 'choice' | 'yesno';

const GROUPS = ['Page', 'Content', 'Links and URL', 'Issues', 'Speed', 'Size and structure', 'In the browser'] as const;
export type PageFieldGroup = (typeof GROUPS)[number];
export const PAGE_FIELD_GROUPS: readonly PageFieldGroup[] = GROUPS;

/** Something a page list can show, sort by and filter on */
export interface PageField {
  /** Stable name, for commands and addresses */
  name: string;
  type: PageFieldType;
  /** In a CSV heading, a terminal and `--list-fields`. Scripts read files by it: it keeps its meaning. */
  label: string;
  /** On the screen, where it differs: there the plain word is for the count that makes the score */
  screenLabel?: string;
  /** What the label cannot say in a column's width */
  hint?: string;
  group: PageFieldGroup;
  unit?: MetricUnit;
  /** A text that holds several values, as `de, en-gb`: `=` finds the pages that have this one among them */
  list?: true;
  /** Every value a `choice` can have, with its words */
  choices?: ReadonlyArray<{ value: string; label: string }>;
}

const INDEXABILITY: Record<Indexability, string> = {
  indexable: 'Indexable',
  noindex: 'Noindex',
  canonicalised: 'Canonical elsewhere',
  blocked: 'Blocked by robots.txt',
  redirect: 'Redirect',
  error: 'Error',
  'not-a-page': 'Not a page',
};

const STATES: Record<PageState, string> = {
  audited: 'Audited',
  redirect: 'Redirect',
  error: 'Error',
  'rate-limited': 'Rate limited',
  'redirect-loop': 'Redirect loop',
  'off-host': 'Redirects to another site',
  'not-html': 'File, not a page',
};

const RENDER: Record<RenderState, string> = {
  done: 'Rendered',
  'time-limit': 'Time limit',
  'load-timeout': 'Load timed out',
  failed: 'Failed',
  skipped: 'Skipped',
  off: 'Not asked for',
};

const CANONICAL: Record<string, string> = {
  self: 'The page itself',
  other: 'Another page',
  none: 'None',
};

const ROBOTS: Record<string, string> = {
  'index-follow': 'index, follow',
  'noindex-follow': 'noindex, follow',
  'index-nofollow': 'index, nofollow',
  'noindex-nofollow': 'noindex, nofollow',
};

const COMPRESSION: Record<HtmlCompression, string> = {
  br: 'Brotli',
  gzip: 'gzip',
  zstd: 'Zstandard',
  deflate: 'deflate',
  other: 'Another kind',
  none: 'Not compressed',
};

const choices = (words: Record<string, string>) => Object.entries(words).map(([value, label]) => ({ value, label }));

/** Numbers whose full label is too long for a column header */
const SHORT: Record<string, string> = {
  lcp_ms: 'LCP',
  cls: 'CLS',
  inp_ms: 'INP',
  fcp_ms: 'FCP',
  ttfb_ms: 'TTFB in browser',
  tbt_ms: 'TBT',
  word_count: 'Words',
  size_bytes: 'HTML size',
  depth: 'Depth',
  redirects: 'Redirects',
  inlinks: 'Inlinks',
  outlinks: 'Outlinks',
  external_links: 'External links',
  title_px: 'Title width',
  description_px: 'Description width',
  cert_days_left: 'Certificate days left',
};

const GROUP_OF: Record<string, PageFieldGroup> = {
  word_count: 'Content',
  images: 'Content',
  response_ms: 'Speed',
  size_bytes: 'Size and structure',
  dom_nodes: 'Size and structure',
  depth: 'Links and URL',
  redirects: 'Page',
  inlinks: 'Links and URL',
  outlinks: 'Links and URL',
  external_links: 'Links and URL',
  inline_svgs: 'Size and structure',
  cert_days_left: 'Page',
};

function metricGroup(name: string, ruleId: string | undefined, render: boolean): PageFieldGroup {
  if (GROUP_OF[name]) return GROUP_OF[name];
  if (!ruleId || ruleId.startsWith('cwv-')) return 'Speed';
  if (render) return 'In the browser';
  if (ruleId.startsWith('perf-') || ruleId.startsWith('security-')) return 'Size and structure';
  return ruleId.startsWith('links-') || ruleId.startsWith('url-') ? 'Links and URL' : 'Content';
}

const inColumns = new Set<string>(COLUMN_METRICS.map(({ name }) => name));
const metricFields: PageField[] = [
  ...COLUMN_METRICS.map(({ name, unit, label }) => ({ name, unit, label, ruleId: undefined, render: false })),
  ...PAGE_METRICS.filter(({ name }) => !inColumns.has(name)).map(({ name, unit, label, ruleId, render }) => ({ name, unit, label, ruleId, render: render === true })),
].map(({ name, unit, label, ruleId, render }) => ({
  name,
  type: 'number' as const,
  unit,
  label: SHORT[name] ?? label,
  ...(SHORT[name] && { hint: label }),
  // The panel counts links, this counts pages; a file keeps the name scripts read
  ...(name === 'inlinks' && { screenLabel: 'Pages linking in' }),
  group: metricGroup(name, ruleId, render),
}));

const FIELDS: PageField[] = [
  { name: 'url', type: 'text', label: 'URL', group: 'Page' },
  { name: 'host', type: 'text', label: 'Host', hint: 'The host in the URL, for a crawl of several', group: 'Page' },
  { name: 'protocol', type: 'text', label: 'Protocol', hint: 'http or https, as in the URL', group: 'Page' },
  { name: 'status', type: 'number', label: 'Status', hint: 'The HTTP status the URL itself answered with', group: 'Page' },
  { name: 'final_status', type: 'number', label: 'Final status', hint: 'The HTTP status after redirects', group: 'Page' },
  { name: 'indexability', type: 'choice', label: 'Indexability', hint: 'Whether a search engine may index the page', group: 'Page', choices: choices(INDEXABILITY) },
  { name: 'indexability_reason', type: 'text', label: 'Why not indexable', group: 'Page' },
  { name: 'canonical', type: 'text', label: 'Canonical', group: 'Page' },
  { name: 'canonical_to', type: 'choice', label: 'Canonical names', hint: 'Which page its canonical names; empty for a URL that is not a page', group: 'Page', choices: choices(CANONICAL) },
  { name: 'in_sitemap', type: 'yesno', label: 'In sitemap', group: 'Page' },
  { name: 'nofollow', type: 'yesno', label: 'Nofollow', hint: 'Its robots meta tag or header says not to follow its links', group: 'Page' },
  { name: 'robots', type: 'choice', label: 'Robots directives', hint: 'Its robots meta tag and X-Robots-Tag header together; index, follow without one', group: 'Page', choices: choices(ROBOTS) },
  { name: 'compression', type: 'choice', label: 'HTML compression', hint: 'How the HTML came compressed', group: 'Page', choices: choices(COMPRESSION) },
  { name: 'redirect_target', type: 'text', label: 'Redirects to', hint: 'Where the first redirect points', group: 'Page' },
  { name: 'final_url', type: 'text', label: 'Final URL', hint: 'Where the redirects ended', group: 'Page' },
  { name: 'state', type: 'choice', label: 'Crawl result', group: 'Page', choices: choices(STATES) },
  { name: 'error', type: 'text', label: 'Error', group: 'Page' },
  { name: 'content_type', type: 'text', label: 'Content type', group: 'Page' },
  { name: 'media_type', type: 'text', label: 'Type of file', hint: 'The content type without its parameters: text/html', group: 'Page' },
  { name: 'page_kind', type: 'text', label: 'Kind of page', group: 'Page' },
  { name: 'schema_types', type: 'text', label: 'Structured data', hint: 'The schema.org types on the page', group: 'Page' },
  { name: 'render_state', type: 'choice', label: 'Browser render', group: 'Page', choices: choices(RENDER) },
  { name: 'title', type: 'text', label: 'Title', group: 'Content' },
  { name: 'description', type: 'text', label: 'Description', hint: 'The meta description', group: 'Content' },
  { name: 'h1', type: 'text', label: 'H1', group: 'Content' },
  { name: 'lang', type: 'text', label: 'Language', group: 'Content' },
  { name: 'hreflang', type: 'text', list: true, label: 'Hreflang', hint: 'The hreflang codes in its HTML or HTTP header; = finds the pages that name one code', group: 'Content' },
  { name: 'modified_on', type: 'text', label: 'Last changed', hint: 'The day the page itself says it was last changed', group: 'Content' },
  { name: 'modified_days', type: 'number', unit: 'days', label: 'Days since last changed', hint: 'From the day the page says it was last changed to the day of the audit', group: 'Content' },
  { name: 'duplicates', type: 'number', label: 'Exact duplicates', hint: 'Other indexable pages with the same content', group: 'Content' },
  { name: 'title_duplicates', type: 'number', label: 'Same title', hint: 'Other indexable pages with the same title', group: 'Content' },
  { name: 'description_duplicates', type: 'number', label: 'Same description', hint: 'Other indexable pages with the same meta description', group: 'Content' },
  { name: 'h1_duplicates', type: 'number', label: 'Same H1', hint: 'Other indexable pages with the same H1', group: 'Content' },
  { name: 'content_hash', type: 'text', label: 'Content hash', hint: 'Equal on pages with the same content', group: 'Content' },
  { name: 'link_score', type: 'number', unit: 'score', label: 'Link Score', hint: 'How much of the site’s internal links lead here, 0 to 100', group: 'Links and URL' },
  { name: 'finding', type: 'text', label: 'What we saw', hint: 'What the checks filtered by said on this page: set with an issue=, fail=, warn= or not_measured= filter', group: 'Issues' },
  { name: 'scored_fails', type: 'number', label: 'Scored fails', screenLabel: 'Fails', hint: 'Checks that failed on this page and count for the score', group: 'Issues' },
  { name: 'scored_warnings', type: 'number', label: 'Scored warnings', screenLabel: 'Warnings', hint: 'Checks that warned on this page and count for the score', group: 'Issues' },
  { name: 'advisory_fails', type: 'number', label: 'Advisory fails', hint: 'Advisory checks that failed on this page: reported, never scored', group: 'Issues' },
  { name: 'advisory_warnings', type: 'number', label: 'Advisory warnings', hint: 'Advisory checks that warned on this page: reported, never scored', group: 'Issues' },
  { name: 'fails', type: 'number', label: 'Fails', screenLabel: 'Fails with advisory', hint: 'Every check that failed on this page, advisory ones too', group: 'Issues' },
  { name: 'warnings', type: 'number', label: 'Warnings', screenLabel: 'Warnings with advisory', hint: 'Every check that warned on this page, advisory ones too', group: 'Issues' },
  { name: 'unmeasured', type: 'number', label: 'Not measured', hint: 'Checks that took no reading on this page', group: 'Issues' },
  ...metricFields,
];

/** Every column, in the order a chooser lists them */
export const PAGE_FIELDS: readonly PageField[] = GROUPS.flatMap((group) => FIELDS.filter((field) => field.group === group));

const byName = new Map(FIELDS.map((field) => [field.name, field]));
export const pageField = (name: string): PageField | undefined => byName.get(name);
export const screenLabel = ({ label, screenLabel: own }: Pick<PageField, 'label' | 'screenLabel'>): string => own ?? label;

/** The counts that make the score, each with the one that is written beside it: `4 +2 advisory` */
export const ADVISORY_BESIDE: Readonly<Record<string, string>> = { scored_fails: 'advisory_fails', scored_warnings: 'advisory_warnings' };
/** The sums of both, and what a list a person reads has in their place */
const SCORED: Readonly<Record<string, string>> = { fails: 'scored_fails', warnings: 'scored_warnings' };

export const DEFAULT_COLUMNS: readonly string[] = [
  'url', 'status', 'indexability', 'title', 'word_count', 'depth', 'inlinks', 'in_sitemap', 'fails', 'warnings', 'response_ms',
];
/** After every other column, so a script that reads a file by position still finds the older ones */
const APART: readonly string[] = Object.entries(ADVISORY_BESIDE).flat();

/** Filters on a check: what it said on the page */
export const RULE_FILTERS = {
  issue: 'Fails or warns on',
  fail: 'Fails',
  warn: 'Warns on',
  not_measured: 'Could not measure',
} as const;
export type RuleFilterName = keyof typeof RULE_FILTERS;

export const PAGE_OPERATORS = {
  '=': 'is',
  '!=': 'is not',
  '~': 'contains',
  '!~': 'does not contain',
  '>': 'is over',
  '>=': 'is at least',
  '<': 'is under',
  '<=': 'is at most',
  ':empty': 'is missing',
  ':set': 'is there',
} as const;
export type PageOperator = keyof typeof PAGE_OPERATORS;

const OPERATORS: Record<PageFieldType, readonly PageOperator[]> = {
  text: ['~', '!~', '=', '!=', ':empty', ':set'],
  number: ['>', '>=', '<', '<=', '=', '!=', ':empty', ':set'],
  choice: ['=', '!=', ':empty', ':set'],
  yesno: ['=', ':empty', ':set'],
};
export const operatorsOf = (field: PageField): readonly PageOperator[] => OPERATORS[field.type];

/** One condition. `values` are alternatives; a `rule` filter's are rule ids. */
export type PageFilter =
  | { kind: 'field'; field: PageField; op: PageOperator; values: string[] }
  | { kind: 'rule'; name: RuleFilterName; values: string[] }
  /** The pages of a folder: its own address and everything under it */
  | { kind: 'folder'; values: string[] };

/** A query a user wrote that cannot be run: the message says what is wrong, `hint` what is possible */
export class PageQueryError extends Error {
  constructor(
    message: string,
    readonly hint?: string
  ) {
    super(message);
    this.name = 'PageQueryError';
  }
}

const FILTER = /^\s*([a-z][a-z0-9_]*)\s*(:empty|:set|<=|>=|!=|!~|=|<|>|~)([\s\S]*)$/;
const STATUS_CLASS = /^[1-5]xx$/i;
const YES = new Set(['yes', 'true', '1']);
const NO = new Set(['no', 'false', '0']);

/**
 * Read one filter: a field, an operator and a value (`word_count<300`,
 * `title~price`, `title:empty`, `status=4xx,5xx`), or a check (`issue=core-title-unique`).
 * Commas are alternatives, except in text, where a comma may be meant.
 *
 * @throws {PageQueryError}
 */
export function parsePageFilter(text: string): PageFilter {
  const match = FILTER.exec(text);
  if (!match) {
    throw new PageQueryError(`"${text}" is not a filter.`, 'Write a field, an operator and a value: word_count<300, title~price, title:empty, status=4xx,5xx or issue=<rule id>.');
  }
  const name = match[1]!;
  const op = match[2] as PageOperator;
  const value = match[3]!.trim();

  if (Object.hasOwn(RULE_FILTERS, name)) {
    if (op !== '=' || !value) throw new PageQueryError(`"${name}" takes a rule id: ${name}=core-title-present.`);
    return { kind: 'rule', name: name as RuleFilterName, values: list(value) };
  }
  if (name === 'folder') {
    const { host, segments } = parseFolder(value);
    if (op !== '=' || (!host && segments.length === 0)) throw new PageQueryError('"folder" takes a folder: folder=/blog or folder=example.com/blog.');
    return { kind: 'folder', values: [value] };
  }
  const field = pageField(name);
  if (!field) throw new PageQueryError(`There is no field "${name}".`, suggestion(name));
  if (!operatorsOf(field).includes(op)) {
    throw new PageQueryError(`"${name}" cannot be compared with "${op}".`, `It takes ${operatorsOf(field).join('  ')}`);
  }
  if (op === ':empty' || op === ':set') {
    if (value) throw new PageQueryError(`"${name}${op}" takes no value.`);
    return { kind: 'field', field, op, values: [] };
  }
  if (!value) throw new PageQueryError(`"${text.trim()}" has no value.`, `To find pages without one, write ${name}:empty.`);
  if (field.type === 'text') return { kind: 'field', field, op, values: [value] };

  const values = op === '=' || op === '!=' ? list(value) : [value];
  for (const one of values) {
    if (field.type === 'number') {
      const isClass = STATUS_CLASS.test(one) && (name === 'status' || name === 'final_status') && (op === '=' || op === '!=');
      if (!isClass && !Number.isFinite(Number(one))) throw new PageQueryError(`"${name}" is a number; "${one}" is not.`);
    } else if (field.type === 'yesno') {
      if (!YES.has(one.toLowerCase()) && !NO.has(one.toLowerCase())) throw new PageQueryError(`"${name}" is yes or no, not "${one}".`);
    } else if (!field.choices!.some((choice) => choice.value === one)) {
      throw new PageQueryError(`"${one}" is not a value of "${name}".`, `One of: ${field.choices!.map((choice) => choice.value).join(', ')}`);
    }
  }
  return { kind: 'field', field, op, values: field.type === 'yesno' ? values.map((one) => (YES.has(one.toLowerCase()) ? 'yes' : 'no')) : values };
}

function list(value: string): string[] {
  const values = value.split(',').map((one) => one.trim()).filter(Boolean);
  if (values.length === 0) throw new PageQueryError(`"${value}" names no value.`);
  return values;
}

/** The names a mistyped one may have meant */
function suggestion(name: string): string {
  const near = FIELDS.filter((field) => field.name.includes(name) || name.includes(field.name) || field.name.split('_').some((part) => part.length > 2 && name.includes(part)));
  return near.length > 0 ? `Did you mean ${near.slice(0, 6).map((field) => field.name).join(', ')}?` : 'seomator pages --list-fields shows every field.';
}

/** A filter in words, for a chip a reader can take away */
export function describePageFilter(filter: PageFilter): string {
  if (filter.kind === 'rule') return `${RULE_FILTERS[filter.name]} ${filter.values.join(' or ')}`;
  if (filter.kind === 'folder') return `In ${filter.values[0]}`;
  const { field, op, values } = filter;
  const words = values.map((value) => field.choices?.find((choice) => choice.value === value)?.label ?? value);
  return [screenLabel(field), PAGE_OPERATORS[op], words.join(' or ')].filter(Boolean).join(' ');
}

/** Ready-made filters */
export interface PageView {
  id: string;
  label: string;
  /** As of a field */
  screenLabel?: string;
  filters: readonly string[];
  /** Which pages it holds, in a sentence */
  hint: string;
  /** The order it is read in, as `sort` is written */
  sort?: string;
  /** Columns it needs beside the usual ones */
  columns?: readonly string[];
}

const INDEXABLE = 'indexability=indexable';

export const PAGE_VIEWS: readonly PageView[] = [
  { id: 'all', label: 'All URLs', filters: [], hint: 'Every URL the crawl requested' },
  { id: 'non-indexable', label: 'Non-indexable', filters: ['indexability!=indexable'], hint: 'URLs a search engine may not index, and why', columns: ['indexability_reason'] },
  { id: 'errors', label: '4xx and 5xx', filters: ['final_status=4xx,5xx'], hint: 'URLs that answer with an error, after any redirect' },
  { id: 'no-answer', label: 'No answer', filters: ['state=error,rate-limited,redirect-loop', 'final_status:empty'], hint: 'URLs that could not be read at all', columns: ['error'] },
  { id: 'redirects', label: 'Redirects', filters: ['redirects>0'], hint: 'URLs that redirect', columns: ['redirect_target', 'final_status'] },
  { id: 'not-in-sitemap', label: 'Not in sitemap', filters: ['in_sitemap=no', INDEXABLE], hint: 'Indexable pages that no sitemap lists' },
  { id: 'in-sitemap-not-indexable', label: 'In sitemap, not indexable', filters: ['in_sitemap=yes', 'indexability!=indexable'], hint: 'URLs a sitemap lists although they cannot be indexed', columns: ['indexability_reason'] },
  { id: 'thin', label: 'Thin content', filters: ['word_count<300', INDEXABLE], hint: 'Indexable pages with under 300 words of main content', sort: 'word_count' },
  { id: 'missing-title', label: 'No title', filters: ['title:empty', INDEXABLE], hint: 'Indexable pages without a title' },
  { id: 'missing-description', label: 'No description', filters: ['description:empty', INDEXABLE], hint: 'Indexable pages without a meta description', columns: ['description'] },
  { id: 'missing-h1', label: 'No H1', filters: ['h1:empty', INDEXABLE], hint: 'Indexable pages without an H1', columns: ['h1'] },
  { id: 'duplicate-content', label: 'Duplicate content', filters: ['duplicates>0'], hint: 'Indexable pages whose content another indexable page has too', sort: 'content_hash', columns: ['duplicates'] },
  { id: 'duplicate-title', label: 'Duplicate titles', filters: ['title_duplicates>0'], hint: 'Indexable pages whose title another indexable page has too', sort: 'title', columns: ['title_duplicates'] },
  { id: 'no-inlinks', label: 'No links to it', filters: ['inlinks=0', INDEXABLE], hint: 'Indexable pages that no crawled page links to at their own address' },
  { id: 'slow', label: 'Slow to answer', filters: ['response_ms>800'], hint: 'URLs that took more than 800 ms to answer', sort: '-response_ms' },
  { id: 'slow-lcp', label: 'Slow LCP', filters: ['lcp_ms>2500'], hint: 'Pages whose largest content took more than 2.5 s to show', sort: '-lcp_ms', columns: ['lcp_ms'] },
  { id: 'scored-failing', label: 'With scored failures', screenLabel: 'With failures', filters: ['scored_fails>0'], hint: 'Pages with a failed check that counts for the score', sort: '-scored_fails' },
  { id: 'failing', label: 'With failures', screenLabel: 'With failures, advisory too', filters: ['fails>0'], hint: 'Pages with a failed check, advisory ones too', sort: '-fails' },
];

export interface PageQuery {
  /** Each as {@link parsePageFilter} reads it; a page has to match all of them */
  filters?: readonly string[];
  /** A ready-made view: its filters are added to `filters`, its order and columns apply where none are given */
  view?: string;
  /** Text in the URL or the title, whatever its case and accents */
  search?: string;
  /** Default {@link DEFAULT_COLUMNS} */
  columns?: readonly string[];
  /** A field's name, `-` before it for the largest first. Default: crawl order. */
  sort?: string;
  /** Default 100; -1 for all */
  limit?: number;
  offset?: number;
}

export type PageValue = string | number | boolean | null;

/** A page's values by field name; `url` is always there */
export type PageRow = { url: string } & Record<string, PageValue>;

export interface PageRows {
  /** Pages that match, on every slice */
  total: number;
  columns: string[];
  rows: PageRow[];
}

/** A query checked and filled in, ready to run */
export interface ResolvedPageQuery {
  filters: PageFilter[];
  search: string;
  columns: PageField[];
  sort: { field: PageField; descending: boolean } | null;
}

/** The columns a view shows when none are chosen */
export function viewColumns(view: PageView | undefined): string[] {
  return [...new Set([...DEFAULT_COLUMNS, ...(view?.columns ?? []), ...APART])];
}

/** The same for a list a person reads: an advisory count stands beside its scored one, in no column of its own */
export function listColumns(view: PageView | undefined): string[] {
  return viewColumns(view).filter((name) => !APART.includes(name)).map((name) => SCORED[name] ?? name);
}

/** The advisory counts to read with these columns and write beside them */
export const besideColumns = (columns: readonly string[]): string[] =>
  columns.flatMap((name) => (ADVISORY_BESIDE[name] && !columns.includes(ADVISORY_BESIDE[name]) ? [ADVISORY_BESIDE[name]] : []));

/** @throws {PageQueryError} */
export function resolvePageQuery(query: PageQuery): ResolvedPageQuery {
  const view = query.view === undefined ? undefined : PAGE_VIEWS.find(({ id }) => id === query.view);
  if (query.view !== undefined && !view) {
    throw new PageQueryError(`There is no view "${query.view}".`, `One of: ${PAGE_VIEWS.map(({ id }) => id).join(', ')}`);
  }
  const known = (name: string): PageField => {
    const field = pageField(name);
    if (!field) throw new PageQueryError(`There is no field "${name}".`, suggestion(name));
    return field;
  };
  const sort = query.sort || view?.sort;
  return {
    filters: [...(view?.filters ?? []), ...(query.filters ?? [])].map(parsePageFilter),
    search: query.search?.trim() ?? '',
    columns: [...new Set(query.columns?.length ? query.columns : viewColumns(view))].map(known),
    sort: sort ? { field: known(sort.replace(/^-/, '')), descending: sort.startsWith('-') } : null,
  };
}
