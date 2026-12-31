/** An audit in numbers and distributions over HTTP */
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import type { SiteReportQuery } from '../storage/audits-db/site-reports-model.js';
import { CSV_DELIMITERS } from '../shared/csv.js';
import { auditIdParam, intParam } from './api.js';
import { delimiterParam, sendCsv } from './csv-response.js';
import { notFound } from './errors.js';
import { checked } from './pages-api.js';
import { HANDLED, type RequestContext, type Route } from './server.js';
import { getSiteReports, reportSections, siteReportsCsv, type SiteReportsDto } from './site-reports.js';
import { siteViewFileName } from './site-views.js';

function reportQuery(query: URLSearchParams): SiteReportQuery {
  const against = query.get('against');
  return {
    sections: reportSections((query.get('section') ?? '').split(',').map((one) => one.trim()).filter(Boolean)),
    ...(against && { against: against === 'none' ? null : against }),
    top: intParam(query, 'top', { min: 1, max: 1000, fallback: 10 }),
  };
}

export function createSiteReportRoutes(deps: { db: () => AuditsDatabase }): Route[] {
  const read = (context: RequestContext, id: string): SiteReportsDto => {
    const reports = checked(() => getSiteReports(deps.db(), id, reportQuery(context.query)));
    if (!reports) throw notFound(`Audit ${id}`);
    return reports;
  };
  return [
    {
      method: 'GET',
      path: '/api/audits/:id/reports',
      purpose:
        'The audit in numbers and distributions, beside the completed crawl before it: ?section=pages,indexability,links,redirects,content,duplicates,social,languages,speed,files,ai (default: all), ?against=<audit id>|none, ?top=<rows of a ranking>',
      handler: (context) => read(context, auditIdParam(context)),
    },
    {
      method: 'GET',
      path: '/api/audits/:id/reports.csv',
      purpose: 'The same numbers as CSV, a record each: the parameters of /reports, and ?delimiter=comma|semicolon|tab',
      handler: async (context) => {
        const id = auditIdParam(context);
        const delimiter = delimiterParam(context.query);
        const pieces = [siteReportsCsv(read(context, id), CSV_DELIMITERS[delimiter])].values();
        await sendCsv(context.res, siteViewFileName(deps.db().getAudit(id)!, 'reports', delimiter), pieces.next(), pieces);
        return HANDLED;
      },
    },
  ];
}
