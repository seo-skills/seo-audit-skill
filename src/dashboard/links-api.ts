/** One audit's links over HTTP: those to or on a page, and the broken ones of the whole site */
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import type { AllLinksQuery, LinkQuery, LinkTargetQuery } from '../storage/audits-db/links-model.js';
import { CSV_DELIMITERS } from '../shared/csv.js';
import { auditIdParam, intParam } from './api.js';
import { delimiterParam, sendCsv } from './csv-response.js';
import { ApiError, notFound } from './errors.js';
import { allLinksCsv, allLinksFileName, auditLinksCsv, linksFileName, listAllLinks, listAuditLinks, listBrokenLinks } from './links.js';
import { checked } from './pages-api.js';
import { HANDLED, type Route } from './server.js';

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

/** Everything a list of links is asked for but its slice */
const linkQueryOf = (query: URLSearchParams): LinkQuery => ({
  ...given(query, ['direction', 'type', 'rel', 'scope', 'check', 'status', 'placement', 'search', 'sort']),
  ...(query.get('self') === '1' && { self: true }),
  ...(query.get('viaRedirects') === '1' && { viaRedirects: true }),
  ...(query.get('repeated') === '1' && { repeated: true }),
});

/** Everything the links of a whole audit are asked for but their slice */
const allLinksQueryOf = (query: URLSearchParams): AllLinksQuery => ({
  ...given(query, ['list', 'scope', 'check', 'type', 'rel', 'placement', 'status', 'search', 'target', 'anchor', 'sort']),
  ...(query.get('withoutAnchor') === '1' && { withoutAnchor: true }),
  ...(query.get('self') === '1' && { self: true }),
  ...(query.get('repeated') === '1' && { repeated: true }),
});

export function createLinkRoutes(deps: { db: () => AuditsDatabase }): Route[] {
  return [
    {
      method: 'GET',
      path: '/api/audits/:id/links',
      purpose:
        'The links to ?url= (?direction=in, the default) or on it (out): ?type=link|image|canonical|redirect, ?rel=followed|nofollow|sponsored|ugc, ?scope=internal|external, ?check=ok|broken|unverified|not-checked|redirect, ?status=404 or 4xx (of the other end), ?placement=content|navigation, ?search=, ?self=1, ?viaRedirects=1, ?repeated=1, ?sort=position|url|anchor|status|type (-field for largest first), ?limit=, ?offset=. "stored": false means the audit has no link list, not that there are no links',
      handler: (context) => {
        const id = auditIdParam(context);
        const { query } = context;
        const url = query.get('url');
        if (!url) throw new ApiError(400, 'invalid-option', '"url" is required: the page to read the links of.', { details: { option: 'url' } });
        const links = checked(() => listAuditLinks(deps.db(), id, url, { ...linkQueryOf(query), ...sliceOf(query) }));
        if (links) return links;
        if (!deps.db().getAudit(id)) throw notFound(`Audit ${id}`);
        throw notFound(`The URL ${url}`, `Audit ${id} neither requested this URL nor found a link to it. List its pages with /api/audits/${id}/pages.`);
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/links.csv',
      purpose: 'Every matching link as CSV: the parameters of /links, all rows, and ?delimiter=comma|semicolon|tab',
      handler: async (context) => {
        const id = auditIdParam(context);
        const { query } = context;
        const url = query.get('url');
        if (!url) throw new ApiError(400, 'invalid-option', '"url" is required: the page to read the links of.', { details: { option: 'url' } });
        const delimiter = delimiterParam(query);
        const request = linkQueryOf(query);
        const pieces = checked(() => auditLinksCsv(deps.db(), id, url, request, CSV_DELIMITERS[delimiter]));
        if (!pieces) throw notFound(`A link list for ${url}`, `/api/audits/${id}/links?url= says why.`);
        await sendCsv(context.res, linksFileName(id, request.direction, delimiter), pieces.next(), pieces);
        return HANDLED;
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
    {
      method: 'GET',
      path: '/api/audits/:id/links/all',
      purpose:
        'Every link of the audit: ?list=links (each link, the default), targets (each linked URL) or anchors (each text), with the links, pages and URLs behind a row. ?scope=internal|external, ?check=ok|broken|unverified|not-checked|redirect, ?type=link|image|canonical|redirect (default: links and images), ?rel=followed|nofollow|sponsored|ugc, ?placement=content|navigation, ?status=404 or 4xx (of the linked URL), ?search=, ?target= (exactly this linked URL), ?anchor= (exactly this text), ?withoutAnchor=1, ?self=1, ?repeated=1, ?sort= (links: position|source|url|anchor|status|type; targets: links|pages|nofollow|anchors|url|status; anchors: links|pages|targets|anchor; -field for largest first), ?limit=, ?offset=',
      handler: (context) => {
        const id = auditIdParam(context);
        const links = checked(() => listAllLinks(deps.db(), id, { ...allLinksQueryOf(context.query), ...sliceOf(context.query) }));
        if (!links) throw notFound(`Audit ${id}`);
        return links;
      },
    },
    {
      method: 'GET',
      path: '/api/audits/:id/links/all.csv',
      purpose: 'Every matching row of a list as CSV: the parameters of /links/all, all rows, and ?delimiter=comma|semicolon|tab',
      handler: async (context) => {
        const id = auditIdParam(context);
        const delimiter = delimiterParam(context.query);
        const request = allLinksQueryOf(context.query);
        const pieces = checked(() => allLinksCsv(deps.db(), id, request, CSV_DELIMITERS[delimiter]));
        if (!pieces) throw notFound(`A link list for audit ${id}`, `/api/audits/${id}/links/all says why.`);
        await sendCsv(context.res, allLinksFileName(id, request.list, delimiter), pieces.next(), pieces);
        return HANDLED;
      },
    },
  ];
}
