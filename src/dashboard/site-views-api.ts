/** Issues by folder, an issue's history and duplicate groups over HTTP */
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { DUPLICATE_KINDS, DUPLICATE_STATES, type DuplicateKind, type DuplicateState, type RuleHistoryQuery } from '../storage/audits-db/site-views-model.js';
import { auditIdParam, intParam } from './api.js';
import { ApiError, notFound } from './errors.js';
import { checked } from './pages-api.js';
import type { Route } from './server.js';
import { getRuleHistory, getSiteRuleHistory, listAuditFolders, listDuplicateGroups } from './site-views.js';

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

const historyQuery = (query: URLSearchParams): RuleHistoryQuery => ({
  ruleIds: list(query, 'rule'),
  categories: list(query, 'category'),
  affected: flag(query, 'affected', false),
  partial: flag(query, 'partial', true),
  allKinds: flag(query, 'all', false),
  limit: intParam(query, 'limit', { min: 1, max: 50, fallback: 10 }),
});

export function createSiteViewRoutes(deps: { db: () => AuditsDatabase }): Route[] {
  const found = <T>(value: T | null, what: string): T => {
    if (value === null) throw notFound(what);
    return value;
  };
  return [
    {
      method: 'GET',
      path: '/api/audits/:id/folders',
      purpose:
        'Issues by folder: hosts, then path segments, with the top checks of each; ?folder=example.com/blog to open one, ?depth=, ?rule=, ?category=, ?affected=1, ?sort= (-affected, -share, -pages, -fails, -warnings, name), ?limit=, ?offset=, ?rules=<n> checks named',
      handler: (context) => {
        const id = auditIdParam(context);
        const { query } = context;
        return found(
          checked(() =>
            listAuditFolders(deps.db(), id, {
              ...(query.get('folder') && { folder: query.get('folder')! }),
              ...(query.get('depth') && { depth: intParam(query, 'depth', { min: 1, max: 20, fallback: 1 }) }),
              ruleIds: list(query, 'rule'),
              categories: list(query, 'category'),
              affected: flag(query, 'affected', false),
              ...(query.get('sort') && { sort: query.get('sort')! }),
              limit: intParam(query, 'limit', { min: 1, max: 500, fallback: 50 }),
              offset: intParam(query, 'offset', { min: 0, max: 10_000_000, fallback: 0 }),
              rules: intParam(query, 'rules', { min: 0, max: 50, fallback: 5 }),
            })
          ),
          `Audit ${id}`
        );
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
        const kinds = oneOf<DuplicateKind>(query, 'kind', DUPLICATE_KINDS.map(({ kind }) => kind));
        const [state] = oneOf<DuplicateState>(query, 'state', Object.keys(DUPLICATE_STATES) as DuplicateState[]);
        return found(
          checked(() =>
            listDuplicateGroups(deps.db(), id, {
              kinds,
              ...(state && { state }),
              ...(query.get('group') && { group: query.get('group')! }),
              ...(query.get('url') && { url: query.get('url')! }),
              ...(query.get('search') && { search: query.get('search')! }),
              limit: intParam(query, 'limit', { min: 1, max: 500, fallback: 50 }),
              offset: intParam(query, 'offset', { min: 0, max: 10_000_000, fallback: 0 }),
              members: intParam(query, 'members', { min: 1, max: 1000, fallback: 10 }),
              memberOffset: intParam(query, 'memberOffset', { min: 0, max: 10_000_000, fallback: 0 }),
            })
          ),
          `Audit ${id}`
        );
      },
    },
  ];
}
