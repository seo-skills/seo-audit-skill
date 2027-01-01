/** The URLs that redirect: how, how often, where they end, and which the site still links to */
import type { ReportSource, SectionDraft } from './draft.js';
import { byDepth, DEPTHS, statusClasses, within } from './parts.js';

const REDIRECTS = ['redirects>0'] as const;
const TYPES: Record<string, string> = { 301: '301 permanent', 302: '302 temporary', 303: '303 see other', 307: '307 temporary', 308: '308 permanent' };

const TYPE_BARS = [
  ...Object.entries(TYPES).map(([id, label]) => ({ id, label, filters: [`status=${id}`] })),
  { id: 'other', label: 'Another status', rare: true, filters: [`status!=${Object.keys(TYPES).join(',')}`] },
  { id: 'none', label: 'Status not stored', rare: true, filters: ['status:empty'] },
];

export function redirectsSection(source: ReportSource): SectionDraft {
  const linked = source.has('inlinks') ? mostLinked(source) : null;
  return {
    figures: [
      { id: 'total', label: 'URLs that redirect', filters: REDIRECTS },
      { id: 'chains', label: 'Redirect chains', tone: 'warn', hint: 'Two redirects or more, one after the other', filters: ['redirects>1'] },
      { id: 'loops', label: 'Redirect loops', tone: 'fail', filters: ['state=redirect-loop'] },
      { id: 'broken', label: 'End in an error', tone: 'fail', hint: 'The last address answers 4xx or 5xx', filters: [...REDIRECTS, 'final_status=4xx,5xx'] },
      { id: 'other-site', label: 'Leave the site', filters: [...REDIRECTS, 'state=off-host'] },
    ],
    charts: [
      {
        id: 'types',
        title: 'Types of redirect',
        hint: 'The status of the first redirect',
        kind: 'parts',
        of: REDIRECTS,
        bars: within(REDIRECTS, TYPE_BARS),
      },
      { id: 'types-by-depth', title: 'Types of redirect by clicks from the start page', hint: 'The status of the first redirect', kind: 'parts', ...byDepth(REDIRECTS, TYPE_BARS) },
      { id: 'final-status', title: 'Where redirects end', hint: 'The status of the last address', kind: 'parts', of: REDIRECTS, bars: within(REDIRECTS, statusClasses('final_status')) },
      {
        id: 'chain-length',
        title: 'Redirects in a row',
        kind: 'buckets',
        of: REDIRECTS,
        bars: [
          { id: '1', label: '1', filters: ['redirects=1'] },
          ...['2', '3', '4'].map((hops) => ({ id: hops, label: hops, tone: 'warn' as const, filters: [`redirects=${hops}`] })),
          { id: '5+', label: '5 or more', tone: 'warn', filters: ['redirects>=5'] },
        ],
      },
      { id: 'depth', title: 'Clicks from the start page', kind: 'buckets', of: REDIRECTS, bars: within(REDIRECTS, DEPTHS.map((bar) => ({ ...bar, rare: true }))) },
      linked && {
        id: 'most-linked',
        title: 'Redirects linked from the most pages',
        hint: 'Pages of the site that link to the address that redirects',
        kind: 'ranking',
        of: linked.total,
        bars: linked.rows.map(({ url, inlinks }) => ({ id: url, label: url, value: inlinks })),
        more: linked.more,
        absentUnknown: true,
      },
    ],
  };
}

function mostLinked(source: ReportSource) {
  const rows = source.db
    .prepare('SELECT url, inlinks FROM audit_pages WHERE audit_id = ? AND redirects > 0 AND inlinks > 0 ORDER BY inlinks DESC, position')
    .all(source.auditId) as Array<{ url: string; inlinks: number }>;
  return { ...source.ranked(rows), total: rows.reduce((sum, row) => sum + row.inlinks, 0) };
}
