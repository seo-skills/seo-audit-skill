/** What a search engine may index, what keeps the rest out, and what the canonicals and the sitemap say */
import type { ReportSource, SectionDraft } from './draft.js';
import { byDepth, HTML_PAGES, INDEXABLE, within } from './parts.js';

const NOT_INDEXABLE = ['indexability!=indexable'] as const;

export function indexabilitySection(source: ReportSource): SectionDraft {
  const sitemap = source.has('in_sitemap');
  const complete = source.db.prepare('SELECT sitemap_complete FROM audit_site WHERE audit_id = ?').pluck().get(source.auditId) !== 0;
  const inSitemap = (id: string, label: string, filters: string[], hint?: string) =>
    sitemap ? { id, label, tone: 'warn' as const, ...(hint && { hint }), filters } : { id, label, tone: 'warn' as const, ...(hint && { hint }), value: null };
  return {
    figures: [
      { id: 'indexable', label: 'Indexable', hint: 'A search engine may index them', filters: INDEXABLE },
      { id: 'not-indexable', label: 'Not indexable', hint: 'Redirects, errors and files included', filters: NOT_INDEXABLE },
      inSitemap('sitemap-not-indexable', 'In sitemap, not indexable', ['in_sitemap=yes', ...NOT_INDEXABLE]),
      inSitemap('indexable-not-in-sitemap', 'Indexable, not in sitemap', ['in_sitemap=no', ...INDEXABLE]),
      { id: 'nofollow', label: 'Nofollow pages', hint: 'Their robots meta tag or header says not to follow their links', filters: [...HTML_PAGES, 'nofollow=yes'] },
    ],
    charts: [
      {
        id: 'reasons',
        title: 'Why URLs are not indexable',
        kind: 'parts',
        of: NOT_INDEXABLE,
        bars: [
          { id: 'noindex', label: 'Noindex', filters: ['indexability=noindex'] },
          { id: 'canonicalised', label: 'Canonical names another page', filters: ['indexability=canonicalised'] },
          { id: 'blocked', label: 'Blocked by robots.txt', filters: ['indexability=blocked'] },
          { id: 'redirect', label: 'Redirect', filters: ['indexability=redirect'] },
          { id: 'error', label: 'Error or no answer', tone: 'fail', filters: ['indexability=error'] },
          { id: 'not-a-page', label: 'Not a page: a file, a redirect loop or another site', filters: ['indexability=not-a-page'] },
        ],
      },
      {
        id: 'by-depth',
        title: 'Indexable by clicks from the start page',
        kind: 'parts',
        ...byDepth([], [
          { id: 'indexable', label: 'Indexable', filters: INDEXABLE },
          { id: 'not-indexable', label: 'Not indexable', filters: NOT_INDEXABLE },
          { id: 'unknown', label: 'Not known', rare: true, filters: ['indexability:empty'] },
        ]),
      },
      {
        id: 'canonicals',
        title: 'Canonicals of the HTML pages',
        kind: 'parts',
        of: HTML_PAGES,
        bars: within(HTML_PAGES, [
          { id: 'self', label: 'The page itself', filters: ['canonical_to=self'] },
          { id: 'other', label: 'Another page', filters: ['canonical_to=other'] },
          { id: 'none', label: 'No canonical', tone: 'warn', filters: ['canonical_to=none'] },
        ]),
      },
      sitemap && {
        id: 'sitemap',
        title: 'Sitemap and index',
        kind: 'parts',
        of: ['in_sitemap:set'],
        bars: [
          { id: 'listed-indexable', label: 'In sitemap, indexable', filters: ['in_sitemap=yes', ...INDEXABLE] },
          { id: 'listed-not-indexable', label: 'In sitemap, not indexable', tone: 'warn', filters: ['in_sitemap=yes', ...NOT_INDEXABLE] },
          { id: 'unlisted-indexable', label: 'Not in sitemap, indexable', tone: 'warn', filters: ['in_sitemap=no', ...INDEXABLE] },
          { id: 'unlisted-not-indexable', label: 'Not in sitemap, not indexable', filters: ['in_sitemap=no', ...NOT_INDEXABLE] },
          { id: 'unknown', label: 'Not known', rare: true, filters: ['in_sitemap:set', 'indexability:empty'] },
        ],
      },
    ],
    notes: [source.hasPages && !sitemap && 'Which URLs a sitemap lists is not known: the crawl read none, or did not finish.', sitemap && !complete && 'Not every sitemap of the site could be read in full, so a URL counted as not in the sitemap may be listed after all.'],
  };
}
