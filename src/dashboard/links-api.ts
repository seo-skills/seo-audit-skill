/** One audit's links over HTTP: those to or on a page, and the broken ones of the whole site */
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import type { LinkQuery, LinkTargetQuery } from '../storage/audits-db/links-model.js';
import { auditIdParam, intParam } from './api.js';
import { ApiError, notFound } from './errors.js';
import { listAuditLinks, listBrokenLinks } from './links.js';
import { checked } from './pages-api.js';
import type { Route } from './server.js';

/** Most links, or linked URLs, in one answer; `offset` moves through the rest */
const MAX_LINKS = 1000;
/** Most pages listed with each broken URL; `/links?url=` has them all */
const MAX_SOURCES = 100;

/** The parameters that are given, by name. Their values are checked where the query is run. */
function given(query: URLSearchParams, names: readonly string[]): Record<string, string> {
  return Object.fromEntries(names.flatMap((name) => (query.get(name) ? [[name, query.get(name)!]] : [])));
}

const sliceOf = (query: URLSearchParams) => ({
  limit: intParam(query, 'limit', { min: 1, max: MAX_LINKS, fallback: 100 }),
  offset: intParam(query, 'offset', { min: 0, max: 100_000_000, fallback: 0 }),
});

export function createLinkRoutes(deps: { db: () => AuditsDatabase }): Route[] {
  return [
    {
      method: 'GET',
      path: '/api/audits/:id/links',
      purpose:
        'The links to ?url= (?direction=in, the default) or on it (out): ?type=link|image|canonical|redirect, ?rel=followed|nofollow|sponsored|ugc, ?scope=internal|external, ?check=ok|broken|unverified|not-checked|redirect, ?status=404 or 4xx (of the other end), ?placement=content|navigation, ?search=, ?self=1, ?sort=position|url|anchor|status|type (-field for largest first), ?limit=, ?offset=. "stored": false means the audit has no link list, not that there are no links',
      handler: (context) => {
        const id = auditIdParam(context);
        const { query } = context;
        const url = query.get('url');
        if (!url) throw new ApiError(400, 'invalid-option', '"url" is required: the page to read the links of.', { details: { option: 'url' } });
        const request = {
          ...given(query, ['direction', 'type', 'rel', 'scope', 'check', 'status', 'placement', 'search', 'sort']),
          ...(query.get('self') === '1' && { self: true }),
          ...sliceOf(query),
        } as LinkQuery;
        const links = checked(() => listAuditLinks(deps.db(), id, url, request));
        if (links) return links;
        if (!deps.db().getAudit(id)) throw notFound(`Audit ${id}`);
        throw notFound(`The URL ${url}`, `Audit ${id} neither requested this URL nor found a link to it. List its pages with /api/audits/${id}/pages.`);
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/links/broken',
      purpose:
        'The broken links of the site: each broken URL, how many pages carry it, and the first ?sources= of them (default 10). ?check=unverified, redirect, ok or not-checked asks for other linked URLs; ?scope=, ?status=, ?search=, ?sort=pages|links|url|status (default -pages), ?limit=, ?offset=',
      handler: (context) => {
        const id = auditIdParam(context);
        const { query } = context;
        const request = {
          ...given(query, ['scope', 'check', 'status', 'search', 'sort']),
          ...sliceOf(query),
          sources: intParam(query, 'sources', { min: 0, max: MAX_SOURCES, fallback: 10 }),
        } as LinkTargetQuery;
        const broken = checked(() => listBrokenLinks(deps.db(), id, request));
        if (!broken) throw notFound(`Audit ${id}`);
        return broken;
      },
    },
  ];
}
