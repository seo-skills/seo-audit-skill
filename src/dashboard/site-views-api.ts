/** Issues by folder, an issue's history, duplicate groups and the pages' files over HTTP */
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { DUPLICATE_KINDS, DUPLICATE_STATES, type DuplicateKind, type DuplicateQuery, type DuplicateState, type FolderQuery, type RuleHistoryQuery } from '../storage/audits-db/site-views-model.js';
import { FILE_FILTERS, type FileQuery } from '../storage/audits-db/files-model.js';
import { CSV_DELIMITERS, type CsvDelimiter } from '../shared/csv.js';
import { auditIdParam, intParam } from './api.js';
import { delimiterParam, sendCsv } from './csv-response.js';
import { ApiError, notFound } from './errors.js';
import { filesCsv, listAuditFiles, wholeFiles } from './files.js';
import { checked } from './pages-api.js';
import { getMenuCounts } from './menu-counts.js';
import { HANDLED, type RequestContext, type Route } from './server.js';
import { duplicatesCsv, foldersCsv, getRuleHistory, getSiteRuleHistory, listAuditFolders, listDuplicateGroups, ruleHistoryCsv, siteViewFileName, wholeGroups, wholeTree } from './site-views.js';

const list = (query: URLSearchParams, name: string): string[] => (query.get(name) ?? '').split(',').map((one) => one.trim()).filter(Boolean);

function flag(query: URLSearchParams, name: string, fallback: boolean): boolean {
  const raw = query.get(name);
  if (raw === null || raw === '') return fallback;
  if (raw === '1' || raw === 'true') return true;
  if (raw === '0' || raw === 'false') return false;
  throw new ApiError(400, 'invalid-option', `"${name}" must be 1 or 0.`, { details: { option: name, allowed: ['1', '0'], received: raw } });
}

/** Values of a fixed set, off a comma-separated parameter */
function oneOf<T extends string>(query: URLSearchParams, name: string, allowed: readonly T[]): T[] {
  const values = list(query, name);
  const wrong = values.find((value) => !(allowed as readonly string[]).includes(value));
  if (wrong !== undefined) throw new ApiError(400, 'invalid-option', `"${wrong}" is not a value of "${name}".`, { details: { option: name, allowed, received: wrong } });
  return values as T[];
}

const folderQuery = (query: URLSearchParams): FolderQuery => ({
  ...(query.get('folder') && { folder: query.get('folder')! }),
  ...(query.get('depth') && { depth: intParam(query, 'depth', { min: 1, max: 20, fallback: 1 }) }),
  ruleIds: list(query, 'rule'),
  categories: list(query, 'category'),
  affected: flag(query, 'affected', false),
  ...(query.get('sort') && { sort: query.get('sort')! }),
  limit: intParam(query, 'limit', { min: 1, max: 500, fallback: 50 }),
  offset: intParam(query, 'offset', { min: 0, max: 10_000_000, fallback: 0 }),
  rules: intParam(query, 'rules', { min: 0, max: 50, fallback: 5 }),
});

function duplicateQuery(query: URLSearchParams): DuplicateQuery {
  const kinds = oneOf<DuplicateKind>(query, 'kind', DUPLICATE_KINDS.map(({ kind }) => kind));
  const [state] = oneOf<DuplicateState>(query, 'state', Object.keys(DUPLICATE_STATES) as DuplicateState[]);
  return {
    kinds,
    ...(state && { state }),
    ...(query.get('group') && { group: query.get('group')! }),
    ...(query.get('url') && { url: query.get('url')! }),
    ...(query.get('search') && { search: query.get('search')! }),
    limit: intParam(query, 'limit', { min: 1, max: 500, fallback: 50 }),
    offset: intParam(query, 'offset', { min: 0, max: 10_000_000, fallback: 0 }),
    members: intParam(query, 'members', { min: 1, max: 1000, fallback: 10 }),
    memberOffset: intParam(query, 'memberOffset', { min: 0, max: 10_000_000, fallback: 0 }),
  };
}

const historyQuery = (query: URLSearchParams): RuleHistoryQuery => ({
  ruleIds: list(query, 'rule'),
  categories: list(query, 'category'),
  affected: flag(query, 'affected', false),
  partial: flag(query, 'partial', true),
  allKinds: flag(query, 'all', false),
  limit: intParam(query, 'limit', { min: 1, max: 50, fallback: 10 }),
});

const FILE_PARAMS: readonly string[] = [...FILE_FILTERS, 'sort', 'limit', 'offset', 'uses', 'usesOffset', 'delimiter'];

/** The values are checked where the query is run. A name that does not exist is refused: left out, it would answer with every file. */
function fileQuery(query: URLSearchParams): FileQuery {
  const wrong = [...query.keys()].find((name) => !FILE_PARAMS.includes(name));
  if (wrong !== undefined) throw new ApiError(400, 'invalid-option', `"${wrong}" is not a parameter of this list.`, { details: { option: wrong, allowed: FILE_PARAMS } });
  return {
  ...(Object.fromEntries([...FILE_FILTERS, 'sort'].flatMap((name) => (query.get(name) ? [[name, query.get(name)!]] : []))) as FileQuery),
  limit: intParam(query, 'limit', { min: 1, max: 1000, fallback: 100 }),
  offset: intParam(query, 'offset', { min: 0, max: 10_000_000, fallback: 0 }),
  uses: intParam(query, 'uses', { min: 0, max: 1000, fallback: 10 }),
  usesOffset: intParam(query, 'usesOffset', { min: 0, max: 10_000_000, fallback: 0 }),
  };
}

export function createSiteViewRoutes(deps: { db: () => AuditsDatabase }): Route[] {
  const found = <T>(value: T | null, what: string): T => {
    if (value === null) throw notFound(what);
    return value;
  };
  const download = async (context: RequestContext, id: string, view: 'folders' | 'duplicates' | 'history' | 'files', csv: (delimiter: CsvDelimiter) => string): Promise<typeof HANDLED> => {
    const delimiter = delimiterParam(context.query);
    const pieces = [csv(CSV_DELIMITERS[delimiter])].values();
    await sendCsv(context.res, siteViewFileName(deps.db().getAudit(id)!, view, delimiter), pieces.next(), pieces);
    return HANDLED;
  };
  return [
    {
      method: 'GET',
      path: '/api/audits/:id/counts',
      purpose: 'How many rows each list of the audit opens with: pages, links, files, open groups of duplicates, fixes; null for a list it did not store',
      handler: (context) => {
        const id = auditIdParam(context);
        return found(getMenuCounts(deps.db(), id), `Audit ${id}`);
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/folders',
      purpose:
        'Issues by folder: hosts, then path segments, with the top checks of each; ?folder=example.com/blog to open one, ?depth=, ?rule=, ?category=, ?affected=1, ?sort= (-affected, -share, -pages, -scored_fails, -scored_warnings, -fails and -warnings with the advisory ones, name), ?limit=, ?offset=, ?rules=<n> checks named',
      handler: (context) => {
        const id = auditIdParam(context);
        const { query } = context;
        return found(checked(() => listAuditFolders(deps.db(), id, folderQuery(query))), `Audit ${id}`);
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/history',
      purpose:
        "On how many pages each check had an issue, over the site's audits up to this one: every check, or ?rule=, ?category=, ?affected=1; ?limit=<audits>, ?partial=0 without interrupted ones, ?all=1 crawls and single pages together",
      handler: (context) => {
        const id = auditIdParam(context);
        return found(checked(() => getRuleHistory(deps.db(), id, historyQuery(context.query))), `Audit ${id}`);
      },
    },
    {
      method: 'GET',
      path: '/api/domains/:domain/history',
      purpose: 'The same up to the latest completed audit of a domain, with the same parameters',
      handler: (context) => {
        const domain = context.params.domain ?? '';
        return found(checked(() => getSiteRuleHistory(deps.db(), domain, historyQuery(context.query))), `A completed audit of ${domain}`);
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/duplicates',
      purpose:
        'Groups of duplicate pages: ?kind=content,near,title,description,h1, ?state=open|canonicalised|not-competing|unknown, ?search=, ?url=<page>, ?group=<id>, ?limit=, ?offset=, ?members=<n per group>, ?memberOffset=',
      handler: (context) => {
        const id = auditIdParam(context);
        const { query } = context;
        return found(checked(() => listDuplicateGroups(deps.db(), id, duplicateQuery(query))), `Audit ${id}`);
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/files',
      purpose:
        'The images, scripts and stylesheets the pages use: ?kind=image|script|style, ?check=ok|broken|redirect|unverified|not-checked, ?scope=own|other, ?search=, ?file=<url>, ?status=404|4xx|none, ?format=, ?host=, ?bytes=<from>-<to>, ?pages=<from>-<to>, ?sort= (-pages, -bytes, status, url), ?limit=, ?offset=, ?uses=<pages per file>, ?usesOffset=',
      handler: (context) => {
        const id = auditIdParam(context);
        const { query } = context;
        return found(checked(() => listAuditFiles(deps.db(), id, fileQuery(query))), `Audit ${id}`);
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/files.csv',
      purpose: 'Every file as CSV: the filters and ?sort= of /files, and ?delimiter=comma|semicolon|tab',
      handler: async (context) => {
        const id = auditIdParam(context);
        const answer = found(checked(() => listAuditFiles(deps.db(), id, wholeFiles(fileQuery(context.query)))), `Audit ${id}`);
        return download(context, id, 'files', (delimiter) => filesCsv(answer, delimiter));
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/folders.csv',
      purpose: 'Every folder at every level as CSV: ?folder=, ?rule=, ?category=, ?affected=1 and ?sort= of /folders, and ?delimiter=comma|semicolon|tab',
      handler: async (context) => {
        const id = auditIdParam(context);
        const answer = found(checked(() => listAuditFolders(deps.db(), id, wholeTree(folderQuery(context.query)))), `Audit ${id}`);
        return download(context, id, 'folders', (delimiter) => foldersCsv(answer, delimiter));
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/history.csv',
      purpose: 'The history as CSV, a record for each check and audit: the parameters of /history, ?search= in the name or id of a check, and ?delimiter=comma|semicolon|tab',
      handler: async (context) => {
        const id = auditIdParam(context);
        const history = found(checked(() => getRuleHistory(deps.db(), id, historyQuery(context.query))), `Audit ${id}`);
        return download(context, id, 'history', (delimiter) => ruleHistoryCsv(history, delimiter, context.query.get('search') ?? ''));
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/duplicates.csv',
      purpose: 'Every page of every duplicate group as CSV: ?kind=, ?state=, ?search=, ?url= and ?group= of /duplicates, and ?delimiter=comma|semicolon|tab',
      handler: async (context) => {
        const id = auditIdParam(context);
        const answer = found(checked(() => listDuplicateGroups(deps.db(), id, wholeGroups(duplicateQuery(context.query)))), `Audit ${id}`);
        return download(context, id, 'duplicates', (delimiter) => duplicatesCsv(answer, delimiter));
      },
    },
  ];
}
