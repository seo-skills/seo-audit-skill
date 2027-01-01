/**
 * The links of the site: where they lead, what came of them, which text they
 * have, and how many a page has and gets.
 *
 * A link is an `<a>`, with text or an image, on another page, as in
 * `LinkCounts`: not a canonical, a redirect, a page's link to itself, nor one
 * read again on a URL that only redirects to the page carrying it.
 */
import type Database from 'better-sqlite3';
import { LINK_FLAGS } from '../link-store.js';
import { getLinksState } from '../links.js';
import { LINK_CHECKS, LINK_TYPES, type LinkCheck } from '../links-model.js';
import { pageAliases, pageKey } from '../page-aliases.js';
import { urlHost } from '../page-explorer.js';
import type { ReportTone } from '../site-reports-model.js';
import type { BarDraft, ChartDraft, FigureDraft, ReportSource, SectionDraft } from './draft.js';
import { HTML_PAGES, rangeChart } from './parts.js';

/** One distinct link, with how often the site has it */
interface LinkRow {
  target: number;
  url: string;
  internal: number;
  check: LinkCheck;
  status: number | null;
  flags: number;
  anchor: string;
  links: number;
}

const SCOPES = [
  { scope: 'internal', label: 'Internal links', internal: 1 },
  { scope: 'external', label: 'External links', internal: 0 },
] as const;

const CHECKS: Record<LinkCheck, { label: string; tone?: ReportTone }> = {
  ok: { label: 'Works' },
  broken: { label: 'Broken', tone: 'fail' },
  unverified: { label: 'Refused or no answer' },
  'not-checked': { label: 'Not checked' },
};

const RELS: Array<{ id: string; label: string; has: (flags: number) => boolean }> = [
  { id: 'followed', label: 'Followed', has: (flags) => (flags & (LINK_FLAGS.nofollow | LINK_FLAGS.sponsored | LINK_FLAGS.ugc)) === 0 },
  { id: 'nofollow', label: 'Nofollow', has: (flags) => (flags & LINK_FLAGS.nofollow) !== 0 },
  { id: 'sponsored', label: 'Sponsored', has: (flags) => (flags & LINK_FLAGS.sponsored) !== 0 },
  { id: 'ugc', label: 'User content', has: (flags) => (flags & LINK_FLAGS.ugc) !== 0 },
];

/** A target list: every key as the links view reads it from an address */
const list = (query: Record<string, string>) => ({ view: 'links' as const, query });

const total = (rows: readonly LinkRow[]) => rows.reduce((sum, row) => sum + row.links, 0);

/** Links by what `keyOf` reads off them, most first */
function tally<Key>(rows: readonly LinkRow[], keyOf: (row: LinkRow) => Key | null): Array<[key: Key, links: number]> {
  const counts = new Map<Key, number>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key !== null) counts.set(key, (counts.get(key) ?? 0) + row.links);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
}

export function linksSection(source: ReportSource): SectionDraft {
  const state = getLinksState(source.db, source.auditId);
  const stored = state !== null && state !== 'missing';
  // A crawl stopped before its first page has no links to count, which is not a site without links
  const rows = !stored || !source.hasPages ? null : readLinks(source.db, source.auditId);
  const of = new Map(SCOPES.map(({ scope, internal }) => [scope, (rows ?? []).filter((row) => row.internal === internal)]));
  source.readKnown(['inlinks', 'outlinks', 'external_links']);

  const figure = (id: string, label: string, scope: 'internal' | 'external', matches: (row: LinkRow) => boolean, query: Record<string, string>, rest: Partial<FigureDraft> = {}): FigureDraft => ({
    id, label, unit: 'links', ...rest, value: rows && total(of.get(scope)!.filter(matches)), target: list({ scope, ...query }),
  });

  return {
    figures: [
      figure('internal', 'Internal links', 'internal', () => true, {}, { hint: 'Every link counts, also one in a menu on every page' }),
      figure('external', 'External links', 'external', () => true, {}),
      figure('internal-broken', 'Broken internal links', 'internal', ({ check }) => check === 'broken', { check: 'broken' }, { tone: 'fail' }),
      figure('external-broken', 'Broken external links', 'external', ({ check }) => check === 'broken', { check: 'broken' }, { tone: 'warn' }),
      figure('internal-nofollow', 'Internal nofollow links', 'internal', ({ flags }) => (flags & LINK_FLAGS.nofollow) !== 0, { rel: 'nofollow' }),
      figure('internal-no-text', 'Internal links without text', 'internal', ({ anchor }) => anchor === '', { withoutAnchor: '1' }, { hint: 'Neither text nor an image with an alt text' }),
    ],
    charts: [
      ...(rows ? linkCharts(source, of) : []),
      rangeChart(source, { id: 'pages-in', title: 'Pages linking to a page', field: 'inlinks', of: HTML_PAGES, cuts: [0, 1, 5, 10, 50, 100], scale: 'count' }),
      rangeChart(source, { id: 'pages-out', title: 'Pages a page links to', field: 'outlinks', of: HTML_PAGES, cuts: [0, 10, 25, 50, 100, 250], scale: 'count' }),
      rangeChart(source, { id: 'external-out', title: 'External links on a page', field: 'external_links', of: HTML_PAGES, cuts: [0, 5, 10, 25, 50, 100], scale: 'count' }),
    ],
    notes: [
      !stored && 'The list of links was not stored for this audit, so links are not counted one by one. Audit the site again to get it.',
      stored && !source.hasPages && 'This audit stored no page, so its links are not known.',
      rows !== null && state === 'partial' && 'The crawl did not finish: these are the links of the pages it stored, and most were not checked.',
    ],
  };
}

function linkCharts(source: ReportSource, of: ReadonlyMap<string, LinkRow[]>): ChartDraft[] {
  const [internal, external] = [of.get('internal')!, of.get('external')!];
  const anchors = (id: string, title: string, scope: string, rows: readonly LinkRow[]): ChartDraft => {
    const texts = tally(rows, ({ anchor }) => anchor || null);
    const shown = source.ranked(texts);
    return {
      id, title, unit: 'links', kind: 'ranking', of: texts.reduce((sum, [, links]) => sum + links, 0), more: shown.more,
      bars: shown.rows.map(([anchor, value]) => ({ id: anchor, label: anchor, value, target: list({ scope, anchor }) })),
    };
  };
  const pages = tally(internal, ({ url }) => url);
  const topPages = source.ranked(pages);
  const hosts = tally(external, ({ url }) => urlHost(url));
  const topHosts = source.ranked(hosts);
  return [
    ...SCOPES.map(({ scope, label }): ChartDraft => {
      const rows = of.get(scope)!;
      return {
        id: `${scope}-check`,
        title: `What came of the ${label.toLowerCase()}`,
        unit: 'links',
        kind: 'parts',
        of: total(rows),
        bars: LINK_CHECKS.map((check): BarDraft => ({
          id: check, ...CHECKS[check], ...(check === 'broken' && scope === 'external' && { tone: 'warn' }), value: total(rows.filter((row) => row.check === check)), target: list({ scope, check }),
        })),
      };
    }),
    ...SCOPES.map(({ scope, label }) => statusChart(scope, label, of.get(scope)!)),
    {
      id: 'rel',
      title: 'Followed and not',
      hint: 'A link can be nofollow and sponsored at once',
      unit: 'links',
      kind: 'coverage',
      of: total(internal) + total(external),
      bars: RELS.map(({ id, label, has }) => ({ id, label, value: total([...internal, ...external].filter(({ flags }) => has(flags))), target: list({ rel: id }) })),
      rows: SCOPES.map(({ scope, label }) => ({
        id: scope, label, of: total(of.get(scope)!),
        bars: RELS.map((rel) => ({ id: rel.id, label: rel.label, value: total(of.get(scope)!.filter(({ flags }) => rel.has(flags))), target: list({ scope, rel: rel.id }) })),
      })),
    },
    {
      id: 'placement',
      title: 'Where on the page',
      hint: 'Navigation is what stands in the nav, header or footer of a page',
      unit: 'links',
      kind: 'parts',
      of: total(internal) + total(external),
      bars: placements([...internal, ...external], {}),
      rows: SCOPES.map(({ scope, label }) => ({ id: scope, label, of: total(of.get(scope)!), bars: placements(of.get(scope)!, { scope }) })),
    },
    {
      id: 'top-pages', title: 'Most linked addresses of the site', unit: 'links', kind: 'ranking', of: total(internal), more: topPages.more,
      bars: topPages.rows.map(([url, value]) => ({ id: url, label: url, value, target: list({ scope: 'internal', target: url }) })),
    },
    {
      id: 'top-hosts', title: 'Most linked other sites', unit: 'links', kind: 'ranking', of: hosts.reduce((sum, [, links]) => sum + links, 0), more: topHosts.more,
      bars: topHosts.rows.map(([host, value]) => ({ id: host, label: host, value })),
    },
    anchors('internal-anchors', 'Most used texts of internal links', 'internal', internal),
    anchors('external-anchors', 'Most used texts of external links', 'external', external),
  ];
}

function placements(rows: readonly LinkRow[], query: Record<string, string>): BarDraft[] {
  const inNavigation = total(rows.filter(({ flags }) => (flags & LINK_FLAGS.navigation) !== 0));
  return [
    { id: 'content', label: 'Content', value: total(rows) - inNavigation, target: list({ ...query, placement: 'content' }) },
    { id: 'navigation', label: 'Navigation', value: inNavigation, target: list({ ...query, placement: 'navigation' }) },
  ];
}

function statusChart(scope: 'internal' | 'external', label: string, rows: readonly LinkRow[]): ChartDraft {
  const statuses = tally(rows, ({ status }) => status).sort((a, b) => a[0] - b[0]);
  return {
    id: `${scope}-status`,
    title: `Status of the pages ${label.toLowerCase()} lead to`,
    hint: 'After redirects',
    unit: 'links',
    kind: 'parts',
    of: total(rows),
    bars: [
      // Another site that refuses a crawler has no broken link: the crawl's own verdict decides, not the number
      ...statuses.map(([status, value]): BarDraft => ({
        id: String(status), label: String(status), value, tone: !rows.some((row) => row.status === status && row.check === 'broken') ? 'neutral' : scope === 'internal' ? 'fail' : 'warn',
        target: status >= 100 && status < 600 ? list({ scope, status: String(status) }) : null,
      })),
      { id: 'none', label: 'Not asked, or no answer', rare: true, value: total(rows.filter(({ status }) => status === null)) },
    ],
  };
}

const [REDIRECT, CANONICAL] = [LINK_TYPES.indexOf('redirect'), LINK_TYPES.indexOf('canonical')];

/** Every distinct link of an audit with how often it is there: a few thousand rows where the edges are hundreds of thousands */
function readLinks(db: Database.Database, auditId: number): LinkRow[] {
  const { repeated, leading } = pageAliases(db, auditId);
  // The order the joins have to run in: see `links.ts`
  const rows = db
    .prepare(
      `SELECT l.id, t.id AS target, t.url, t.internal, COALESCE(t.verdict, 'not-checked') AS "check", t.status, l.flags, l.anchor, COUNT(*) AS links
       FROM audit_link_targets t CROSS JOIN audit_links l ON l.target_id = t.id CROSS JOIN audit_link_edges e ON e.link_id = l.id
       WHERE t.audit_id = @audit AND l.type NOT IN (${CANONICAL}, ${REDIRECT}) AND t.page_id IS NOT e.page_id
         AND e.page_id NOT IN (SELECT value FROM json_each(@repeated))
       GROUP BY l.id`
    )
    .all({ audit: auditId, repeated: JSON.stringify([...repeated]) }) as Array<LinkRow & { id: number }>;

  // A page the crawl has only under a URL that redirects to it links to itself by its own address
  const onPage = db.prepare(
    `SELECT l.id, t.url, COUNT(*) AS links FROM audit_link_edges e CROSS JOIN audit_links l ON l.id = e.link_id CROSS JOIN audit_link_targets t ON t.id = l.target_id
     WHERE e.page_id = ? AND l.type NOT IN (${CANONICAL}, ${REDIRECT}) AND t.page_id IS NOT e.page_id GROUP BY l.id`
  );
  const own = new Map<number, number>();
  for (const [page, ids] of leading) {
    for (const id of ids) {
      if (repeated.has(id)) continue;
      for (const link of onPage.all(id) as Array<{ id: number; url: string; links: number }>) if (pageKey(link.url) === page) own.set(link.id, (own.get(link.id) ?? 0) + link.links);
    }
  }
  return own.size === 0 ? rows : rows.map((row) => ({ ...row, links: row.links - (own.get(row.id) ?? 0) })).filter(({ links }) => links > 0);
}
