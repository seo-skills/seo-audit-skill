/** One audit's pages over HTTP: the list, what it can be asked, its CSV, and one page in full */
import type { PageDocument } from '../diff/stored.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { PAGE_FIELDS, PAGE_VIEWS, PageQueryError, type PageQuery } from '../storage/audits-db/page-explorer-model.js';
import { CSV_DELIMITERS } from '../shared/csv.js';
import { auditIdParam, intParam } from './api.js';
import { delimiterParam, sendCsv } from './csv-response.js';
import { ApiError, notFound } from './errors.js';
import { HANDLED, type RequestContext, type Route } from './server.js';
import { getPageContents } from './page-contents.js';
import { getPageSchema } from './page-schema.js';
import { getPageDetail, getPagePlace, getPagesOverview, listAuditPages, pagesCsv, pagesFileName } from './pages.js';

/** Most pages in one answer; the CSV has them all */
const MAX_PAGES = 1000;

const queryOf = (query: URLSearchParams): PageQuery => ({
  filters: query.getAll('filter').filter(Boolean),
  ...(query.get('view') && { view: query.get('view')! }),
  ...(query.get('search') && { search: query.get('search')! }),
  ...(query.get('columns') && { columns: query.get('columns')!.split(',').map((name) => name.trim()).filter(Boolean) }),
  ...(query.get('sort') && { sort: query.get('sort')! }),
});

function urlParam({ query }: RequestContext): string {
  const url = query.get('url');
  if (!url) throw new ApiError(400, 'invalid-option', '"url" is required: the page to read.', { details: { option: 'url' } });
  return url;
}

function documentParam({ query }: RequestContext): PageDocument {
  const document = query.get('document') || 'source';
  if (document !== 'source' && document !== 'rendered') {
    throw new ApiError(400, 'invalid-option', '"document" must be source or rendered.', { details: { option: 'document', allowed: ['source', 'rendered'], received: document } });
  }
  return document;
}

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
        await sendPages(deps.db(), context);
        return HANDLED;
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/page',
      purpose: 'Everything stored about ?url=: facts, numbers with their limits, issues, robots.txt, and the page in earlier audits',
      handler: (context) => {
        const id = auditIdParam(context);
        const url = urlParam(context);
        found(deps.db().getAudit(id), id);
        const page = getPageDetail(deps.db(), id, url);
        if (!page) throw notFound(`The page ${url}`, `Audit ${id} did not request this URL. List its pages with /api/audits/${id}/pages.`);
        return page;
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/pages/place',
      purpose: 'Where ?url= is in the list the other parameters of /pages ask for, and the pages before and after it',
      handler: (context) => {
        const id = auditIdParam(context);
        const url = urlParam(context);
        return found(checked(() => getPagePlace(deps.db(), id, url, queryOf(context.query))), id);
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/page/contents',
      purpose: "The images and the structured data in ?url='s stored HTML; ?document=source|rendered. \"stored\": false means the HTML is not there, not that the page has none",
      handler: (context) => {
        const id = auditIdParam(context);
        const url = urlParam(context);
        return found(getPageContents(deps.db(), id, url, documentParam(context)), id);
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/page/structured-data',
      purpose: "?url='s structured data as a tree, each issue on the field it is about, held to schema.org and Google's documentation; ?document=source|rendered. Read from the stored HTML: \"stored\": false means that is not there",
      handler: async (context) => {
        const id = auditIdParam(context);
        const url = urlParam(context);
        return found(await getPageSchema(deps.db(), id, url, documentParam(context)), id);
      },
    },
  ];
}

async function sendPages(db: AuditsDatabase, context: RequestContext): Promise<void> {
  const id = auditIdParam(context);
  const audit = db.getAudit(id);
  if (!audit) throw notFound(`Audit ${id}`);
  const delimiter = delimiterParam(context.query);
  const query = queryOf(context.query);
  const pieces = pagesCsv(db, audit, query, CSV_DELIMITERS[delimiter]);
  const first = checked(() => pieces.next());
  await sendCsv(context.res, pagesFileName(audit, query.view, delimiter), first, pieces);
}
