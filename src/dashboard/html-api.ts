/**
 * Stored page HTML over HTTP: whether an audit has it, a page's versions, one
 * page's HTML, and what changed on a page between two audits.
 */
import { diffStoredPages, listPageVersions, missingHtml, pageLines, readStoredPage, type DiffView, type PageDocument, type PageLines, type PageVersion } from '../diff/index.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import type { HtmlStatus, StoredPageHtml } from '../storage/html-store.js';
import { auditIdParam, checkAuditId, intParam } from './api.js';
import { ApiError, notFound } from './errors.js';
import type { RequestContext, Route } from './server.js';

/** `GET /api/audits/:id/html`, and the desktop app's `db:html-status` */
export interface AuditHtmlDto extends HtmlStatus {
  auditId: string;
  /** With a page asked for: the audits that have its HTML, newest first */
  versions?: PageVersion[];
}

/** `GET /api/audits/:id/html/page`, and the desktop app's `db:page-html` */
export type PageHtmlDto = StoredPageHtml & { auditId: string };

/** Null when there is no such audit */
export function getAuditHtml(db: AuditsDatabase, auditId: string, url?: string, document?: PageDocument): AuditHtmlDto | null {
  if (!db.getAudit(auditId)) return null;
  return { auditId, ...db.html.status(auditId), ...(url !== undefined && { versions: listPageVersions(db, url, document) }) };
}

export function getPageHtml(db: AuditsDatabase, auditId: string, url: string, document?: PageDocument): PageHtmlDto | null {
  const page = readStoredPage(db, auditId, url, document);
  return page && { auditId, ...page };
}

/** `GET /api/audits/:id/html/lines`, and the desktop app's `db:page-lines`: a stored page to read, a slice at a time */
export interface PageLinesDto extends PageLines, Pick<StoredPageHtml, 'url' | 'kind' | 'hash' | 'rawBytes' | 'storedBytes'> {
  auditId: string;
}

export interface PageLinesQuery {
  auditId: string;
  url: string;
  document?: PageDocument;
  view?: DiffView;
  from?: number;
  count?: number;
  /** Only lines that hold this text, whatever its case */
  search?: string;
  /** Lines uncut; in the text view also what each block is, its links, and images by their text */
  rich?: boolean;
}

/** Most lines one request gives */
export const MAX_LINES = 5000;

/** A page's lines, or why its HTML is not there; null when there is no such audit */
export function getPageLines(db: AuditsDatabase, query: PageLinesQuery): PageLinesDto | { unavailable: string } | null {
  if (!db.getAudit(query.auditId)) return null;
  const page = readStoredPage(db, query.auditId, query.url, query.document);
  if (!page) return { unavailable: missingHtml(db, query.auditId, query.url, query.document) };
  const { html, ...rest } = page;
  return { auditId: query.auditId, ...rest, ...pageLines(html, { ...query, address: page.url, count: Math.min(query.count ?? 1000, MAX_LINES) }) };
}

function choice<T extends string>(query: URLSearchParams, name: string, allowed: readonly [T, ...T[]]): T {
  const raw = query.get(name) || allowed[0];
  if ((allowed as readonly string[]).includes(raw)) return raw as T;
  throw new ApiError(400, 'invalid-option', `"${name}" must be ${allowed.join(' or ')}.`, {
    details: { option: name, allowed, received: raw },
  });
}

const flag = (query: URLSearchParams, name: string): boolean => /1|true/.test(choice(query, name, ['0', '1', 'false', 'true']));

const documentParam = (query: URLSearchParams) => choice(query, 'document', ['source', 'rendered']);

function urlParam(query: URLSearchParams): string {
  const url = query.get('url');
  if (url) return url;
  throw new ApiError(400, 'invalid-option', '"url" is missing: the address of a page in the audit.', { details: { option: 'url' } });
}

export function createHtmlRoutes(deps: { db: () => AuditsDatabase }): Route[] {
  const known = (context: RequestContext): string => {
    const id = auditIdParam(context);
    if (!deps.db().getAudit(id)) throw notFound(`Audit ${id}`, 'GET /api/audits lists the stored audits.');
    return id;
  };
  return [
    {
      method: 'GET',
      path: '/api/audits/:id/html',
      purpose: "Whether an audit's page HTML is stored; with ?url= also the audits that have that page",
      handler: (context) =>
        getAuditHtml(deps.db(), known(context), context.query.get('url') ?? undefined, documentParam(context.query)),
    },
    {
      method: 'GET',
      path: '/api/audits/:id/html/page',
      // As JSON, never as a page: this origin holds the dashboard's cookie
      purpose: "One page's stored HTML: ?url=, ?document=source|rendered",
      handler: (context) => {
        const id = known(context);
        const url = urlParam(context.query);
        const document = documentParam(context.query);
        const page = getPageHtml(deps.db(), id, url, document);
        if (!page) throw notFound('The HTML of this page', missingHtml(deps.db(), id, url, document));
        return page;
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/html/lines',
      purpose: "One page's stored HTML or text as lines: ?url=, ?view=text|html, ?document=source|rendered, ?rich=1 for whole lines, block kinds and links, ?search=, ?from=, ?count=",
      handler: (context) => {
        const id = known(context);
        const { query } = context;
        return getPageLines(deps.db(), {
          auditId: id,
          url: urlParam(query),
          document: documentParam(query),
          view: choice<DiffView>(query, 'view', ['text', 'html']),
          rich: flag(query, 'rich'),
          ...(query.get('search') && { search: query.get('search')! }),
          from: intParam(query, 'from', { min: 0, max: 100_000_000, fallback: 0 }),
          count: intParam(query, 'count', { min: 1, max: MAX_LINES, fallback: 1000 }),
        });
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/html/diff',
      purpose:
        'What changed on ?url= since the audit before, or ?against=<id>: ?view=text|html, ?raw=1, ?rich=1 for block kinds, links and images, ?whole=1 for every row unfolded and uncut, ?document=source|rendered, ?context=, ?maxRows=; ?from=&rows= for unchanged lines left out',
      handler: (context) => {
        const id = known(context);
        const { query } = context;
        const against = query.get('against') || undefined;
        if (against !== undefined && !deps.db().getAudit(checkAuditId(against))) throw notFound(`Audit ${against}`);
        return diffStoredPages(deps.db(), {
          url: urlParam(query),
          auditId: id,
          ...(against !== undefined && { against }),
          document: documentParam(query),
          view: choice<DiffView>(query, 'view', ['text', 'html']),
          raw: flag(query, 'raw'),
          rich: flag(query, 'rich'),
          whole: flag(query, 'whole'),
          context: intParam(query, 'context', { min: 0, max: 100_000, fallback: 3 }),
          maxRows: intParam(query, 'maxRows', { min: 0, max: 1_000_000, fallback: 5000 }),
          ...(query.has('from') && {
            range: {
              from: intParam(query, 'from', { min: 0, max: 100_000_000, fallback: 0 }),
              count: intParam(query, 'rows', { min: 1, max: MAX_LINES, fallback: 500 }),
            },
          }),
        });
      },
    },
  ];
}
