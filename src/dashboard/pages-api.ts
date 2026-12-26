/** One audit's pages over HTTP: the list, what it can be asked, its CSV, and one page in full */
import type { ServerResponse } from 'node:http';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { PAGE_FIELDS, PAGE_VIEWS, PageQueryError, type PageQuery } from '../storage/audits-db/page-explorer-model.js';
import { CSV_DELIMITERS, type CsvDelimiterName } from '../csv.js';
import { auditIdParam, intParam } from './api.js';
import { ApiError, notFound } from './errors.js';
import { HANDLED, type RequestContext, type Route } from './server.js';
import { getPageDetail, getPagesOverview, listAuditPages, pagesCsv, pagesFileName } from './pages.js';

/** Most pages in one answer; the CSV has them all */
const MAX_PAGES = 1000;

const queryOf = (query: URLSearchParams): PageQuery => ({
  filters: query.getAll('filter').filter(Boolean),
  ...(query.get('view') && { view: query.get('view')! }),
  ...(query.get('search') && { search: query.get('search')! }),
  ...(query.get('columns') && { columns: query.get('columns')!.split(',').map((name) => name.trim()).filter(Boolean) }),
  ...(query.get('sort') && { sort: query.get('sort')! }),
});

/** A query that cannot be run is the caller's to correct, with the reason */
export function checked<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof PageQueryError) throw new ApiError(400, 'invalid-option', error.message, { ...(error.hint && { hint: error.hint }) });
    throw error;
  }
}

export function createPageRoutes(deps: { db: () => AuditsDatabase }): Route[] {
  const found = <T>(value: T | null, id: string): T => {
    if (value === null) throw notFound(`Audit ${id}`);
    return value;
  };
  return [
    {
      method: 'GET',
      path: '/api/page-fields',
      purpose: "The columns and views of an audit's page list, by name",
      handler: () => ({ fields: PAGE_FIELDS, views: PAGE_VIEWS }),
    },
    {
      method: 'GET',
      path: '/api/audits/:id/pages',
      purpose:
        "An audit's pages: ?filter= (repeat it; word_count<300, title~price, title:empty, status=4xx,5xx, issue=<rule id>), ?view=, ?search=, ?columns=, ?sort= (-field for largest first), ?limit=, ?offset=",
      handler: (context) => {
        const id = auditIdParam(context);
        const { query } = context;
        const slice = {
          limit: intParam(query, 'limit', { min: 1, max: MAX_PAGES, fallback: 100 }),
          offset: intParam(query, 'offset', { min: 0, max: 10_000_000, fallback: 0 }),
        };
        return found(checked(() => listAuditPages(deps.db(), id, { ...queryOf(query), ...slice })), id);
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/pages/overview',
      purpose: 'How many pages each ready-made view of the page list holds, the checks to filter by, and the fields that have values',
      handler: (context) => {
        const id = auditIdParam(context);
        return found(getPagesOverview(deps.db(), id), id);
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/pages.csv',
      purpose: 'Every matching page as CSV: the parameters of /pages, all rows, and ?delimiter=comma|semicolon|tab',
      handler: async (context) => {
        await sendCsv(deps.db(), context);
        return HANDLED;
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/page',
      purpose: 'Everything stored about ?url=: facts, numbers with their limits, issues, robots.txt, and the page in earlier audits',
      handler: (context) => {
        const id = auditIdParam(context);
        const url = context.query.get('url');
        if (!url) throw new ApiError(400, 'invalid-option', '"url" is required: the page to read.', { details: { option: 'url' } });
        found(deps.db().getAudit(id), id);
        const page = getPageDetail(deps.db(), id, url);
        if (!page) throw notFound(`The page ${url}`, `Audit ${id} did not request this URL. List its pages with /api/audits/${id}/pages.`);
        return page;
      },
    },
  ];
}

/** The reader took what was written, or went away */
function drained(res: ServerResponse): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      res.off('drain', done).off('close', done);
      resolve();
    };
    res.on('drain', done).on('close', done);
  });
}

async function sendCsv(db: AuditsDatabase, context: RequestContext): Promise<void> {
  const id = auditIdParam(context);
  const audit = db.getAudit(id);
  if (!audit) throw notFound(`Audit ${id}`);
  const name = context.query.get('delimiter') || 'comma';
  if (!Object.hasOwn(CSV_DELIMITERS, name)) {
    throw new ApiError(400, 'invalid-option', `"${name}" is not a delimiter.`, { details: { option: 'delimiter', allowed: Object.keys(CSV_DELIMITERS), received: name } });
  }
  const query = queryOf(context.query);
  const pieces = pagesCsv(db, audit, query, CSV_DELIMITERS[name as CsvDelimiterName]);
  // The first piece runs the query, so what is wrong with it is still an error and not a broken file
  const first = checked(() => pieces.next());

  const { res } = context;
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${pagesFileName(audit, query.view, name as CsvDelimiterName)}"`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  try {
    for (let piece = first; !piece.done; piece = pieces.next()) {
      if (res.destroyed) return;
      // Wait for a slow reader rather than hold the whole file; and let other requests in between
      if (!res.write(piece.value)) await drained(res);
      else await new Promise((resume) => setImmediate(resume));
    }
    res.end();
  } catch (error) {
    // The headers are gone, so a cut connection is the only way left to say the file is not whole
    console.error('  The CSV export failed:', error);
    res.destroy();
  }
}
