/**
 * The dashboard's read endpoints.
 *
 * Handlers are thin: they validate what came off the wire, call a shared
 * query, and return a value the router serializes. Anything that needs to
 * write its own response (an export download) returns `HANDLED`.
 */

import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import type { AuditStatus } from '../storage/types.js';
import { getAuditsDbPath } from '../storage/paths.js';
import { getVersion } from '../version.js';
import { categories } from '../categories/index.js';
import { getRuleCount } from '../rules/registry.js';
import {
  renderHtmlReport,
  renderMarkdownReport,
  jsonBytes,
  renderLlmReport,
} from '../reporters/index.js';
import { fullJson, summaryDocument } from './audit-json.js';
import { ApiError, invalidId, notFound } from './errors.js';
import { HANDLED, Responded, type RequestContext, type Route } from './server.js';
import { compareChangedPages, compareChanges, comparePage, compareStored, pairOf } from './comparison.js';
import { comparisonCsv, comparisonFileName, isComparisonCsvKind } from './comparison-csv.js';
import { delimiterParam, sendCsv } from './csv-response.js';
import { CSV_DELIMITERS } from '../shared/csv.js';
import { CHANGE_KINDS, ISSUE_CHANGES, isChangeKind, type ChangeKind, type IssueChange, type PageChangeQuery } from '../storage/audits-db/crawl-diff-model.js';
import {
  countAudits,
  getAuditDetail,
  getRulePages,
  getTrend,
  listAudits,
  listDomains,
} from './queries.js';
import type { Capabilities } from './audit-session.js';
import type { UpdateStatusDto } from './contract.js';
import type { EarlierRun, ProjectSettingsDto } from './project-settings.js';
import { tildePath } from '../shared/tilde-path.js';
import { checkDisabled, noticeFor, openChannel, statusFrom } from '../update/check.js';
import { readCache } from '../update/cache.js';
import { pathKind } from '../update/install-kind.js';

/** Ids the CLI has ever generated: a date, then a short random suffix */
const AUDIT_ID = /^[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9]{1,12}$/;

/** A page of results is capped so one request cannot pull the whole table */
const MAX_LIMIT = 200;

export interface ApiDependencies {
  db: () => AuditsDatabase;
  capabilities: Capabilities;
  /** When the server started, for uptime */
  startedAt: number;
  /** How this CLI was invoked, so the docs can show the right command */
  invocation: 'npx' | 'global';
  /** The configuration the next run reads. Handed in: reading it loads every rule, which reading audits does not need. */
  projectSettings: (earlier: EarlierRun | null) => ProjectSettingsDto;
  /** Every route, for the self-describing index */
  routes: () => Route[];
}

export function checkAuditId(id: string): string {
  if (!AUDIT_ID.test(id)) throw invalidId(id);
  return id;
}

export function auditIdParam(context: RequestContext): string {
  return checkAuditId(context.params.id ?? '');
}

/** The most sitemap URLs a comparison lists: what one sitemap file may hold */
const MAX_SITEMAP_URLS = 50_000;

/** The `against` parameter: a stored audit's id, or undefined for the audit before */
function againstParam({ query }: RequestContext): string | undefined {
  const against = query.get('against');
  if (against !== null && !AUDIT_ID.test(against)) throw invalidId(against);
  return against ?? undefined;
}

/**
 * What a comparison route answers when there is nothing to compare: null for a
 * site's first audit, which is an answer; 404 for an audit that is not stored.
 */
function noComparison(db: AuditsDatabase, id: string, against: string | undefined): null {
  if (!db.getAudit(id)) throw notFound(`Audit ${id}`);
  if (against === undefined) return null;
  throw notFound(`Audit ${against}`, 'Choose a stored audit of the same domain to compare against.');
}

/** Which changed pages to list, off the query string */
function pageChangeQuery(query: URLSearchParams): PageChangeQuery {
  const kindsOf = (name: string): ChangeKind[] => {
    const kinds = (query.get(name) ?? '').split(',').filter(Boolean);
    if (!kinds.every(isChangeKind)) {
      throw new ApiError(400, 'invalid-option', `"${name}" names a kind of change that does not exist.`, {
        details: { option: name, allowed: CHANGE_KINDS.map(({ kind }) => kind), received: query.get(name) },
      });
    }
    return kinds;
  };
  const kinds = kindsOf('kind');
  const notKinds = kindsOf('not');
  const lastKinds = kindsOf('last');
  const rules = (query.get('rule') ?? '').split(',').map((id) => id.trim()).filter(Boolean);
  const issue = query.get('issue') || undefined;
  if (issue && !ISSUE_CHANGES.some(({ change }) => change === issue)) {
    throw new ApiError(400, 'invalid-option', `"${issue}" is not something that happens to an issue.`, {
      details: { option: 'issue', allowed: ISSUE_CHANGES.map(({ change }) => change), received: issue },
    });
  }
  return {
    ...(kinds.length > 0 && { kinds }),
    ...(notKinds.length > 0 && { notKinds }),
    ...(lastKinds.length > 0 && { lastKinds }),
    ...(rules.length === 1 && { ruleId: rules[0]! }),
    ...(rules.length > 1 && { ruleIds: rules }),
    ...(query.get('html') === 'same' && { sameHtml: true }),
    ...(issue && { issue: issue as IssueChange }),
    ...(query.get('search') && { search: query.get('search')! }),
    unchanged: ['1', 'true'].includes(query.get('unchanged') ?? ''),
    limit: intParam(query, 'limit', { min: 1, max: MAX_LIMIT, fallback: 100 }),
    offset: intParam(query, 'offset', { min: 0, max: 1_000_000, fallback: 0 }),
  };
}

/** Parse a bounded integer query parameter */
export function intParam(
  query: URLSearchParams,
  name: string,
  { min, max, fallback }: { min: number; max: number; fallback: number }
): number {
  const raw = query.get(name);
  if (raw === null || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    // No silent clamping: an agent's typo should fail loudly rather than
    // quietly return a different page of results than it asked for.
    throw new ApiError(400, 'invalid-option', `"${name}" must be an integer between ${min} and ${max}.`, {
      details: { option: name, allowed: `${min}–${max}`, received: raw },
    });
  }
  return value;
}

/** Reads the cache and never the network: the check itself is the CLI's, once a day */
export function updateStatus(env: NodeJS.ProcessEnv = process.env): UpdateStatusDto {
  const current = getVersion();
  try {
    const cache = readCache(openChannel(env).namespace);
    const { status, latest, checkedAt } = statusFrom(cache, current, checkDisabled(env) !== null);
    const notice = status === 'available' || status === 'withdrawn' ? noticeFor(cache, { current, kind: pathKind(), command: 'serve', now: new Date() }) : null;
    return { status, current, ...(latest && { latest }), ...(checkedAt && { checkedAt }), ...(notice && { message: notice.line }) };
  } catch {
    // An update base that is no address: the CLI says so where it is used
    return { status: 'error', current };
  }
}

const EXPORT_FORMATS = ['html', 'markdown', 'json', 'json-full', 'llm'] as const;
type ExportFormat = (typeof EXPORT_FORMATS)[number];

const EXPORT_EXTENSIONS: Record<ExportFormat, string> = {
  html: 'html',
  markdown: 'md',
  json: 'json',
  'json-full': 'json',
  llm: 'txt',
};

const EXPORT_TYPES: Record<ExportFormat, string> = {
  html: 'text/html; charset=utf-8',
  markdown: 'text/markdown; charset=utf-8',
  json: 'application/json; charset=utf-8',
  'json-full': 'application/json; charset=utf-8',
  llm: 'text/plain; charset=utf-8',
};

function exportFormat(query: URLSearchParams): ExportFormat {
  const raw = query.get('format') ?? 'html';
  if (!(EXPORT_FORMATS as readonly string[]).includes(raw)) {
    throw new ApiError(400, 'invalid-option', `"${raw}" is not an export format.`, {
      details: { option: 'format', allowed: EXPORT_FORMATS },
    });
  }
  return raw as ExportFormat;
}

/** Build the read routes */
export function createReadRoutes(deps: ApiDependencies): Route[] {
  return [
    {
      method: 'GET',
      path: '/api',
      purpose: 'This route index',
      handler: () => ({
        name: 'SEOmator dashboard API',
        version: getVersion(),
        routes: deps
          .routes()
          .map((route) => ({ method: route.method, path: route.path, purpose: route.purpose }))
          .sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method)),
      }),
    },
    {
      method: 'GET',
      path: '/api/info',
      purpose: 'Build facts: version, rule and category counts, capabilities, database path',
      handler: () => ({
        version: getVersion(),
        ruleCount: getRuleCount(),
        categoryCount: categories.length,
        categories: categories.map((c) => ({ id: c.id, name: c.name, weight: c.weight })),
        dbPath: tildePath(getAuditsDbPath()),
        capabilities: deps.capabilities,
        invocation: deps.invocation,
        uptimeSeconds: Math.round((Date.now() - deps.startedAt) / 1000),
      }),
    },
    {
      method: 'GET',
      path: '/api/update-status',
      purpose: 'Whether a newer version is out, from what the last update check stored; asks nobody',
      handler: () => updateStatus(),
    },
    {
      method: 'GET',
      path: '/api/project-settings',
      purpose: 'The configuration the next run will read; ?audit= adds what that audit used and the run would not apply',
      handler: ({ query }) => {
        const id = query.get('audit');
        return deps.projectSettings(id === null ? null : deps.db().getAudit(checkAuditId(id)));
      },
    },
    {
      method: 'GET',
      path: '/api/audits',
      purpose: 'List completed audits, newest first; ?status=interrupted, running or all for the others',
      handler: ({ query }) =>
        listAudits(deps.db(), {
          ...(query.get('domain') && { domain: query.get('domain')! }),
          ...(query.get('status') && { status: query.get('status')! as AuditStatus | 'all' }),
          limit: intParam(query, 'limit', { min: 1, max: MAX_LIMIT, fallback: 50 }),
          offset: intParam(query, 'offset', { min: 0, max: 1_000_000, fallback: 0 }),
        }),
    },
    {
      method: 'GET',
      path: '/api/audit-count',
      purpose: 'How many audits are stored, in every state: { total }; ?domain=',
      handler: ({ query }) => ({ total: countAudits(deps.db(), query.get('domain') || undefined) }),
    },
    {
      method: 'GET',
      path: '/api/audits/:id',
      purpose: 'One stored audit, aggregated to one row per rule',
      handler: (context) => {
        const detail = getAuditDetail(deps.db(), auditIdParam(context));
        if (!detail) throw notFound(`Audit ${context.params.id}`, 'GET /api/audits lists the stored audits.');
        return detail;
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/rules/:ruleId/pages',
      purpose: 'Every page one rule ran on, for the per-rule drill-down',
      handler: (context) => {
        const id = auditIdParam(context);
        const result = getRulePages(deps.db(), id, context.params.ruleId ?? '', {
          limit: intParam(context.query, 'limit', { min: 1, max: MAX_LIMIT, fallback: 100 }),
          offset: intParam(context.query, 'offset', { min: 0, max: 1_000_000, fallback: 0 }),
        });
        if (!result) throw notFound(`Audit ${id}`);
        return result;
      },
    },
    {
      method: 'DELETE',
      path: '/api/audits/:id',
      purpose: 'Delete one stored audit and everything under it',
      handler: (context) => {
        const id = auditIdParam(context);
        if (!deps.db().deleteAudit(id)) throw notFound(`Audit ${id}`);
        return new Responded(204, undefined);
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/export',
      purpose: 'Download an audit as html, markdown, llm text, json (a summary: one entry per check) or json-full (every finding)',
      handler: async (context) => {
        const id = auditIdParam(context);
        const format = exportFormat(context.query);
        const detail = getAuditDetail(deps.db(), id);
        if (!detail) throw notFound(`Audit ${id}`);

        // The filename is built from the validated id alone, so nothing a
        // caller sends can shape the Content-Disposition header.
        const headers = {
          'Content-Type': EXPORT_TYPES[format],
          'Content-Disposition': `attachment; filename="seo-report-${id}${format === 'json-full' ? '-full' : ''}.${EXPORT_EXTENSIONS[format]}"`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        };

        if (format === 'json-full') {
          context.res.writeHead(200, headers);
          // A download given up half way is the reader's choice, not a failure
          await pipeline(Readable.from(fullJson(deps.db(), detail)), context.res).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error;
          });
          return HANDLED;
        }

        const body =
          format === 'html'
            ? renderHtmlReport(detail.result)
            : format === 'markdown'
              ? renderMarkdownReport(detail.result)
              : format === 'llm'
                ? renderLlmReport(detail.result)
                : jsonBytes(summaryDocument(detail));

        context.res.writeHead(200, {
          ...headers,
          'Content-Length': String(Buffer.byteLength(body)),
        });
        context.res.end(body);
        return HANDLED;
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/compare',
      purpose: 'Compare an audit with the one before it, or with ?against=<id>',
      handler: (context) => {
        const id = auditIdParam(context);
        const against = againstParam(context);
        return compareStored(deps.db(), id, against) ?? noComparison(deps.db(), id, against);
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/compare/changes',
      purpose: 'What changed since: pages by kind of change, issues per rule page by page, robots.txt, sitemaps; ?against=, ?urls=<n> sitemap URLs listed',
      handler: (context) => {
        const id = auditIdParam(context);
        const against = againstParam(context);
        const sitemapUrls = intParam(context.query, 'urls', { min: 0, max: MAX_SITEMAP_URLS, fallback: 100 });
        return compareChanges(deps.db(), id, against, { sitemapUrls }) ?? noComparison(deps.db(), id, against);
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/compare/pages',
      purpose: 'The pages that changed; ?against=, ?kind=title,status, ?not=new (leave a kind out), ?last=new (list a kind after the others), ?rule= (one or more, comma-separated), ?issue=, ?html=same (pages where something differs though their HTML does not), ?search=, ?unchanged=1, ?limit=, ?offset=',
      handler: (context) => {
        const id = auditIdParam(context);
        const against = againstParam(context);
        return compareChangedPages(deps.db(), id, against, pageChangeQuery(context.query)) ?? noComparison(deps.db(), id, against);
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/compare/csv',
      purpose: 'The comparison as CSV: ?rows=issues (each check, with its pages counted) or ?rows=pages (the parameters of /compare/pages, all rows); ?against=, ?delimiter=comma|semicolon|tab',
      handler: async (context) => {
        const id = auditIdParam(context);
        const against = againstParam(context);
        const rows = context.query.get('rows') || 'issues';
        if (!isComparisonCsvKind(rows)) {
          throw new ApiError(400, 'invalid-option', `"${rows}" is not something to export.`, { details: { option: 'rows', allowed: ['issues', 'pages'], received: rows } });
        }
        const delimiter = delimiterParam(context.query);
        const { limit: _, offset: __, ...query } = pageChangeQuery(context.query);
        const pair = pairOf(deps.db(), id, against);
        if (!pair) return noComparison(deps.db(), id, against);
        const pieces = comparisonCsv(deps.db(), pair, rows, query, CSV_DELIMITERS[delimiter]);
        await sendCsv(context.res, comparisonFileName(pair, rows, delimiter), pieces.next(), pieces);
        return HANDLED;
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/compare/page',
      purpose: 'Every change on one page, ?url=<the page>; ?against=',
      handler: (context) => {
        const id = auditIdParam(context);
        const against = againstParam(context);
        const url = context.query.get('url');
        if (!url) throw new ApiError(400, 'invalid-option', '"url" must name a page.', { details: { option: 'url' } });
        const page = comparePage(deps.db(), id, against, url);
        if (page) return page;
        if (compareChangedPages(deps.db(), id, against, { limit: 1 }) === null) return noComparison(deps.db(), id, against);
        throw notFound(`The page ${url} in these audits`, 'GET /api/audits/:id/compare/pages lists the pages that changed.');
      },
    },
    {
      method: 'GET',
      path: '/api/domains',
      purpose: 'One row per audited domain: latest score, movement, sparkline',
      handler: () => listDomains(deps.db()),
    },
    {
      method: 'GET',
      path: '/api/domains/:domain/trend',
      purpose: "A domain's score history, oldest first",
      handler: (context) =>
        getTrend(
          deps.db(),
          context.params.domain ?? '',
          intParam(context.query, 'limit', { min: 1, max: 100, fallback: 10 })
        ),
    },
  ];
}
