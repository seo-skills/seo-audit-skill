/**
 * The HTTP adapter: the same surface the Electron preload exposes, backed by
 * the dashboard's REST API.
 *
 * The renderer never learns which one it is talking to. That is the whole
 * point of the seam — one React app, two hosts.
 *
 * The token travels as an `HttpOnly` cookie the server set when it served this
 * page, so nothing here handles it; `credentials: 'same-origin'` is what makes
 * the browser send it.
 */

import type {
  AuditRunArgs,
  RunState,
  AppInfoIpc,
  UpdateStatusDto,
  ProjectSettingsDto,
  AuditDetail,
  AuditDuplicatesDto,
  AuditFilesDto,
  MenuCounts,
  AuditFoldersDto,
  AllLinksDto,
  AllLinksQuery,
  AuditHtmlDto,
  AuditLinksDto,
  AuditPagesDto,
  BrokenLinksDto,
  CsvDelimiterName,
  AuditSummaryDto,
  ComparisonCsvKind,
  CrawlChanges,
  DbListAuditsArgs,
  DbPageHtmlArgs,
  DbRuleHistoryArgs,
  DbScoreTrendArgs,
  DomainSummary,
  LinkQuery,
  LinkTargetQuery,
  DuplicateQuery,
  FileQuery,
  FolderQuery,
  PageChange,
  PageChangeQuery,
  PageComparison,
  PageContentsDto,
  PageDetailDto,
  PageHtmlDto,
  PageSchemaDto,
  PagePlaceDto,
  PageQuery,
  PagesOverviewDto,
  PageLinesDto,
  PageLinesQuery,
  HistoryExportQuery,
  RuleHistoryDto,
  RuleHistoryQuery,
  ScoreTrendPointDto,
  StoredComparison,
  StoredPageDiff,
  StoredPageDiffOptions,
  ReportFormat,
} from '../../electron/shared/ipc-types.js';
import type { SiteReportQuery, SiteReportsDto } from '../../electron/shared/ipc-types.js';

/** What the API says when something goes wrong */
export interface ApiFailure {
  code: string;
  message: string;
  hint?: string;
  details?: Record<string, unknown>;
}

export class HttpApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly hint: string | undefined;

  /**
   * `failure` is whatever the response body carried, which is not always the
   * envelope this client expects: a reverse proxy's HTML 502, a truncated body,
   * a server of a different vintage. When `failure.message` came back undefined
   * the error was built as `Error('')`, and an empty string is falsy — so every
   * `if (error)` in the UI skipped, and a failed read rendered as an empty
   * database. An error must never be able to describe itself as nothing.
   */
  constructor(status: number, failure: Partial<ApiFailure> | null | undefined) {
    super(
      typeof failure?.message === 'string' && failure.message.trim() !== ''
        ? failure.message
        : `The server returned ${status}.`
    );
    this.name = 'HttpApiError';
    this.status = status;
    this.code = typeof failure?.code === 'string' ? failure.code : 'unknown';
    this.hint = failure?.hint;
  }
}

/** Raised when the server is not answering at all — it was stopped, usually */
export class ServerUnreachableError extends Error {
  constructor() {
    super('The dashboard server is not responding.');
    this.name = 'ServerUnreachableError';
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      headers: { Accept: 'application/json', ...(init.headers ?? {}) },
    });
  } catch {
    // A network-level failure from a same-origin fetch means the server went
    // away: the CLI was stopped, or the machine slept. The UI says so rather
    // than showing an empty history.
    throw new ServerUnreachableError();
  }

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? (JSON.parse(text) as unknown) : null;
  } catch {
    // An HTML error page from a proxy, say. Not JSON, not a reason to throw a
    // SyntaxError past the status check below and lose the status entirely.
    body = null;
  }

  if (!response.ok) {
    // Only an object-shaped `error` is the envelope; a bare string or a missing
    // one lets HttpApiError fall back to a message derived from the status.
    const raw = (body as { error?: unknown } | null)?.error;
    const failure =
      raw !== null && typeof raw === 'object' ? (raw as Partial<ApiFailure>) : undefined;
    throw new HttpApiError(response.status, failure);
  }

  return body as T;
}

function queryString(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const rendered = search.toString();
  return rendered ? `?${rendered}` : '';
}

/** A read where "not there" is an answer, not a failure */
const orNull = <T>(read: Promise<T>): Promise<T | null> =>
  read.catch((error: unknown) => {
    if (error instanceof HttpApiError && error.status === 404) return null;
    throw error;
  });

const auditPath = (auditId: string): string => `/api/audits/${encodeURIComponent(auditId)}`;

function pageQueryString({ filters = [], view, search, columns, sort, limit, offset }: PageQuery, more: Record<string, string> = {}): string {
  const rest = queryString({ view, search, columns: columns?.join(','), sort, limit, offset, ...more });
  const repeated = new URLSearchParams(filters.map((filter) => ['filter', filter])).toString();
  return repeated ? `${rest || '?'}${rest ? '&' : ''}${repeated}` : rest;
}

const pageChangeParams = (query: PageChangeQuery) => ({
  kind: query.kinds?.join(','),
  not: query.notKinds?.join(','),
  last: query.lastKinds?.join(','),
  rule: query.ruleId,
  issue: query.issue,
  html: query.sameHtml ? 'same' : undefined,
  search: query.search,
  unchanged: query.unchanged ? 1 : undefined,
});

const folderParams = ({ ruleIds, categories, affected, ...query }: FolderQuery) => ({
  ...query,
  rule: ruleIds?.join(','),
  category: categories?.join(','),
  affected: affected ? 1 : undefined,
});

const historyParams = ({ ruleIds, categories, affected, partial, allKinds, limit }: RuleHistoryQuery) => ({
  rule: ruleIds?.join(','),
  category: categories?.join(','),
  affected: affected ? 1 : undefined,
  partial: partial === false ? 0 : undefined,
  all: allKinds ? 1 : undefined,
  limit,
});

const allLinksParams = ({ withoutAnchor, self, repeated, ...query }: AllLinksQuery) => ({ ...query, withoutAnchor: withoutAnchor ? 1 : undefined, self: self ? 1 : undefined, repeated: repeated ? 1 : undefined });

const duplicateParams = ({ kinds, ...query }: DuplicateQuery) => ({ kind: kinds?.join(','), ...query });

/** `against=none` is a query's null: compare with no audit */
const reportParams = ({ sections, against, top }: SiteReportQuery) => ({ section: sections?.join(','), against: against === null ? 'none' : against, top });

/** The read half of the dashboard API, shaped like the Electron bridge */
export const httpApi = {
  listAudits: (args: DbListAuditsArgs = {}): Promise<AuditSummaryDto[]> =>
    request(`/api/audits${queryString({ domain: args.domain, status: args.status, limit: args.limit, offset: args.offset })}`),

  getAuditDetail: (auditId: string): Promise<AuditDetail | null> =>
    request<AuditDetail>(`/api/audits/${encodeURIComponent(auditId)}`).catch((error: unknown) => {
      if (error instanceof HttpApiError && error.status === 404) return null;
      throw error;
    }),

  getScoreTrend: (args: DbScoreTrendArgs): Promise<ScoreTrendPointDto[]> =>
    request(`/api/domains/${encodeURIComponent(args.domain)}/trend${queryString({ limit: args.limit })}`),

  listDomains: (): Promise<DomainSummary[]> => request('/api/domains'),

  getAuditedDomains: async (): Promise<string[]> =>
    (await httpApi.listDomains()).map((domain) => domain.domain),

  getAppInfo: (): Promise<AppInfoIpc> => request('/api/info'),

  getProjectSettings: (auditId?: string): Promise<ProjectSettingsDto> =>
    request(`/api/project-settings${queryString({ audit: auditId })}`),

  getUpdateStatus: (): Promise<UpdateStatusDto | null> => request('/api/update-status'),

  compare: (auditId: string, against?: string): Promise<StoredComparison | null> =>
    request(`/api/audits/${encodeURIComponent(auditId)}/compare${queryString({ against })}`),

  compareChanges: (auditId: string, against?: string, sitemapUrls?: number): Promise<CrawlChanges | null> =>
    request(`/api/audits/${encodeURIComponent(auditId)}/compare/changes${queryString({ against, urls: sitemapUrls })}`),

  comparePages: (
    auditId: string,
    against?: string,
    query: PageChangeQuery = {}
  ): Promise<{ total: number; pages: PageChange[] } | null> =>
    request(
      `/api/audits/${encodeURIComponent(auditId)}/compare/pages${queryString({
        against,
        ...pageChangeParams(query),
        limit: query.limit,
        offset: query.offset,
      })}`
    ),

  comparePage: (auditId: string, against: string | undefined, url: string): Promise<PageComparison | null> =>
    request<PageComparison>(`/api/audits/${encodeURIComponent(auditId)}/compare/page${queryString({ against, url })}`).catch(
      (error: unknown) => {
        if (error instanceof HttpApiError && error.status === 404) return null;
        throw error;
      }
    ),

  listPages: (auditId: string, query: PageQuery = {}) => orNull(request<AuditPagesDto>(`${auditPath(auditId)}/pages${pageQueryString(query)}`)),

  getPagesOverview: (auditId: string) => orNull(request<PagesOverviewDto>(`${auditPath(auditId)}/pages/overview`)),

  getPageDetail: (auditId: string, url: string) => orNull(request<PageDetailDto>(`${auditPath(auditId)}/page${queryString({ url })}`)),

  getPagePlace: (auditId: string, url: string, { limit: _, offset: __, ...query }: PageQuery = {}) =>
    orNull(request<PagePlaceDto>(`${auditPath(auditId)}/pages/place${pageQueryString(query, { url })}`)),

  getPageContents: (auditId: string, url: string, document?: DbPageHtmlArgs['document']) =>
    orNull(request<PageContentsDto>(`${auditPath(auditId)}/page/contents${queryString({ url, document })}`)),

  getPageSchema: (auditId: string, url: string, document?: DbPageHtmlArgs['document']) =>
    orNull(request<PageSchemaDto>(`${auditPath(auditId)}/page/structured-data${queryString({ url, document })}`)),

  exportLinks: async (auditId: string, url: string, { self, viaRedirects, repeated, limit: _, offset: __, ...query }: LinkQuery, delimiter: CsvDelimiterName): Promise<void> => {
    window.location.href = `${auditPath(auditId)}/links.csv${queryString({ url, ...query, self: self ? 1 : undefined, viaRedirects: viaRedirects ? 1 : undefined, repeated: repeated ? 1 : undefined, delimiter })}`;
  },

  exportPages: async (auditId: string, query: PageQuery, delimiter: CsvDelimiterName): Promise<void> => {
    // A download, not a fetch: the browser writes it to disk as it arrives
    window.location.href = `${auditPath(auditId)}/pages.csv${pageQueryString(query, { delimiter })}`;
  },

  listLinks: (auditId: string, url: string, { self, viaRedirects, repeated, ...query }: LinkQuery = {}) =>
    orNull(request<AuditLinksDto>(`${auditPath(auditId)}/links${queryString({ url, ...query, self: self ? 1 : undefined, viaRedirects: viaRedirects ? 1 : undefined, repeated: repeated ? 1 : undefined })}`)),

  listBrokenLinks: (auditId: string, query: LinkTargetQuery = {}) => orNull(request<BrokenLinksDto>(`${auditPath(auditId)}/links/broken${queryString({ ...query })}`)),

  listAllLinks: (auditId: string, query: AllLinksQuery = {}) => orNull(request<AllLinksDto>(`${auditPath(auditId)}/links/all${queryString(allLinksParams(query))}`)),

  exportAllLinks: async (auditId: string, { limit: _, offset: __, ...query }: AllLinksQuery, delimiter: CsvDelimiterName): Promise<void> => {
    window.location.href = `${auditPath(auditId)}/links/all.csv${queryString({ ...allLinksParams(query), delimiter })}`;
  },

  getHtmlStatus: ({ auditId, url, document }: { auditId: string; url?: string; document?: DbPageHtmlArgs['document'] }) =>
    orNull(request<AuditHtmlDto>(`${auditPath(auditId)}/html${queryString({ url, document })}`)),

  getPageHtml: ({ auditId, url, document }: DbPageHtmlArgs) =>
    orNull(request<PageHtmlDto>(`${auditPath(auditId)}/html/page${queryString({ url, document })}`)),

  getPageLines: ({ auditId, rich, ...query }: PageLinesQuery) =>
    orNull(request<PageLinesDto | { unavailable: string }>(`${auditPath(auditId)}/html/lines${queryString({ ...query, rich: rich ? 1 : undefined })}`)),

  diffPage: ({ auditId, url, against, document, view, raw, rich, whole, context, maxRows, range }: StoredPageDiffOptions) =>
    orNull(
      request<StoredPageDiff>(
        `${auditPath(auditId)}/html/diff${queryString({ url, against, document, view, raw: raw ? 1 : undefined, rich: rich ? 1 : undefined, whole: whole ? 1 : undefined, context, maxRows, from: range?.from, rows: range?.count })}`
      )
    ),

  getSiteReports: (auditId: string, query: SiteReportQuery = {}) => orNull(request<SiteReportsDto>(`${auditPath(auditId)}/reports${queryString(reportParams(query))}`)),

  exportSiteReports: async (auditId: string, query: SiteReportQuery, delimiter: CsvDelimiterName): Promise<void> => {
    window.location.href = `${auditPath(auditId)}/reports.csv${queryString({ ...reportParams(query), delimiter })}`;
  },

  listFolders: (auditId: string, query: FolderQuery = {}) => orNull(request<AuditFoldersDto>(`${auditPath(auditId)}/folders${queryString(folderParams(query))}`)),

  getRuleHistory: ({ auditId, domain, ...query }: DbRuleHistoryArgs) =>
    orNull(request<RuleHistoryDto>(`${auditId === undefined ? `/api/domains/${encodeURIComponent(domain)}` : auditPath(auditId)}/history${queryString(historyParams(query))}`)),

  getMenuCounts: (auditId: string) => orNull(request<MenuCounts>(`${auditPath(auditId)}/counts`)),

  listDuplicates: (auditId: string, query: DuplicateQuery = {}) =>
    orNull(request<AuditDuplicatesDto>(`${auditPath(auditId)}/duplicates${queryString(duplicateParams(query))}`)),

  listFiles: (auditId: string, query: FileQuery = {}) => orNull(request<AuditFilesDto>(`${auditPath(auditId)}/files${queryString({ ...query })}`)),

  exportFolders: async (auditId: string, query: FolderQuery, delimiter: CsvDelimiterName): Promise<void> => {
    window.location.href = `${auditPath(auditId)}/folders.csv${queryString({ ...folderParams(query), delimiter })}`;
  },

  exportHistory: async (auditId: string, { search, ...query }: HistoryExportQuery, delimiter: CsvDelimiterName): Promise<void> => {
    window.location.href = `${auditPath(auditId)}/history.csv${queryString({ ...historyParams(query), search, delimiter })}`;
  },

  exportDuplicates: async (auditId: string, query: DuplicateQuery, delimiter: CsvDelimiterName): Promise<void> => {
    window.location.href = `${auditPath(auditId)}/duplicates.csv${queryString({ ...duplicateParams(query), delimiter })}`;
  },

  exportFiles: async (auditId: string, { limit: _, offset: __, uses: ___, usesOffset: ____, ...query }: FileQuery, delimiter: CsvDelimiterName): Promise<void> => {
    window.location.href = `${auditPath(auditId)}/files.csv${queryString({ ...query, delimiter })}`;
  },

  deleteAudit: (auditId: string): Promise<void> =>
    request(`/api/audits/${encodeURIComponent(auditId)}`, { method: 'DELETE' }),

  /** Exports are a browser download, not a fetch — the server sets the filename */
  exportUrl: (auditId: string, format: ReportFormat): string =>
    `/api/audits/${encodeURIComponent(auditId)}/export?format=${format}`,

  countAudits: async (domain?: string): Promise<number> => (await request<{ total: number }>(`/api/audit-count${queryString({ domain })}`)).total,

  exportComparison: async (auditId: string, against: string, rows: ComparisonCsvKind, query: PageChangeQuery, delimiter: CsvDelimiterName): Promise<void> => {
    window.location.href = `${auditPath(auditId)}/compare/csv${queryString({ against, rows, ...pageChangeParams(query), delimiter })}`;
  },
};

export type HttpApi = typeof httpApi;

/** Starting, watching and cancelling a run over HTTP */
export const httpRuns = {
  start: async (args: AuditRunArgs): Promise<{ runId: string; run: RunState }> =>
    request('/api/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    }),

  resume: async (auditId: string): Promise<{ runId: string; run: RunState }> =>
    request(`${auditPath(auditId)}/resume`, { method: 'POST' }),

  cancel: async (): Promise<void> => {
    await request('/api/runs/current', { method: 'DELETE' });
  },

  getState: async (): Promise<RunState | null> => {
    const { run } = await request<{ run: RunState | null }>('/api/runs/current');
    return run;
  },

  /** A finished run's detail, for a result the server could not store */
  getResult: (runId: string) => request<unknown>(`/api/runs/${encodeURIComponent(runId)}/result`),

  save: (runId: string): Promise<{ auditId: string }> =>
    request(`/api/runs/${encodeURIComponent(runId)}/save`, { method: 'POST' }),

  exportUrl: (runId: string, format: string): string =>
    `/api/runs/${encodeURIComponent(runId)}/export?format=${format}`,
};

/**
 * Watch the run over Server-Sent Events, one stream per *visible* tab.
 *
 * Node's http is HTTP/1.1 and browsers allow six connections per host, so a
 * few background tabs each holding a stream would starve the dashboard's own
 * fetches. A hidden tab closes its stream; a tab that comes back opens one and
 * gets a fresh snapshot, which is why no replay buffer is needed.
 *
 * @param onState - Called with every state, including the snapshot on connect
 * @returns Unsubscribe
 */
export function subscribeToRun(
  onState: (state: RunState) => void,
  primitives: {
    EventSource?: typeof globalThis.EventSource;
    document?: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;
  } = {}
): () => void {
  const Source = primitives.EventSource ?? globalThis.EventSource;
  const doc = primitives.document ?? globalThis.document;
  if (!Source || !doc) return () => {};

  let source: EventSource | null = null;

  const open = (): void => {
    if (source) return;
    source = new Source('/api/events', { withCredentials: true });
    const handle = (event: MessageEvent): void => {
      try {
        onState(JSON.parse(event.data) as RunState);
      } catch {
        // A malformed frame is not worth tearing the stream down for.
      }
    };
    // `snapshot` on connect, `state` on every change; both carry a RunState.
    source.addEventListener('snapshot', handle as EventListener);
    source.addEventListener('state', handle as EventListener);
    // `error` is EventSource's transport event; it reconnects on its own, so
    // there is nothing to do here but let it.
  };

  const close = (): void => {
    source?.close();
    source = null;
  };

  const onVisibility = (): void => {
    if (doc.visibilityState === 'hidden') close();
    else open();
  };

  doc.addEventListener('visibilitychange', onVisibility);
  if (doc.visibilityState !== 'hidden') open();

  return () => {
    doc.removeEventListener('visibilitychange', onVisibility);
    close();
  };
}
