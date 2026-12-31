/** What the crawl met: pages, files, redirects and errors, and where it found them */
import type { BarDraft, ReportSource, SectionDraft } from './draft.js';
import { byDepth, HTML_PAGES, statusClasses, valueBars } from './parts.js';

export function pagesSection(source: ReportSource): SectionDraft {
  const statuses = source.values('status', []).sort((a, b) => Number(a.value) - Number(b.value));
  const hosts = source.values('host', []);
  const shownHosts = source.ranked(hosts);
  const found = source.has('in_sitemap') && source.has('inlinks');
  return {
    figures: [
      { id: 'total', label: 'URLs crawled', hint: 'Every address the crawl asked for', filters: [] },
      { id: 'html', label: 'HTML pages', hint: 'Answered 2xx with a page of their own', filters: HTML_PAGES },
      { id: 'files', label: 'Files', hint: 'Linked like a page, and not one: a PDF, an image', filters: ['redirects=0', 'state=not-html', 'status=2xx'] },
      { id: 'redirects', label: 'Redirects', filters: ['redirects>0'] },
      { id: 'broken', label: 'Broken', tone: 'fail', hint: 'Answered 4xx or 5xx, without a redirect', filters: ['redirects=0', 'status=4xx,5xx'] },
      { id: 'no-answer', label: 'No answer', hint: 'Timed out, refused the connection or failed another way', filters: ['redirects=0', 'status:empty'] },
    ],
    charts: [
      {
        id: 'kinds',
        title: 'What the URLs are',
        kind: 'parts',
        of: [],
        bars: [
          { id: 'html', label: 'HTML pages', filters: HTML_PAGES },
          { id: 'files', label: 'Files', filters: ['redirects=0', 'state=not-html', 'status=2xx'] },
          { id: 'redirects', label: 'Redirects', filters: ['redirects>0'] },
          { id: 'broken', label: 'Broken', tone: 'fail', filters: ['redirects=0', 'status=4xx,5xx'] },
          { id: 'no-answer', label: 'No answer', filters: ['redirects=0', 'status:empty'] },
          { id: 'unread', label: 'Answered, but could not be read', rare: true, filters: ['redirects=0', 'status=2xx', 'state!=audited,not-html'] },
          { id: 'other', label: 'Another answer', rare: true, filters: ['redirects=0', 'status!=2xx,4xx,5xx'] },
        ],
      },
      {
        id: 'status-codes',
        title: 'Status codes',
        hint: 'What each URL itself answered, before any redirect was followed',
        kind: 'parts',
        of: [],
        bars: [
          ...valueBars('status', [], statuses).map((bar): BarDraft => ({ ...bar, tone: Number(bar.id) >= 400 && Number(bar.id) < 600 ? 'fail' : 'neutral' })),
          { id: 'none', label: 'No answer', rare: true, filters: ['status:empty'] },
        ],
      },
      { id: 'status-by-depth', title: 'Status by clicks from the start page', kind: 'parts', ...byDepth([], statusClasses('status')) },
      found && {
        id: 'found-in',
        title: 'Where the URLs were found',
        hint: 'A link counts when a crawled page carries it, a sitemap when the crawl read it',
        kind: 'parts',
        of: [],
        bars: [
          { id: 'links-and-sitemap', label: 'Links and a sitemap', filters: ['in_sitemap=yes', 'inlinks>0'] },
          { id: 'links', label: 'Links only', filters: ['in_sitemap=no', 'inlinks>0'] },
          { id: 'sitemap', label: 'A sitemap only', filters: ['in_sitemap=yes', 'inlinks=0'] },
          { id: 'neither', label: 'Neither: the start page, or named by a redirect, canonical or hreflang', filters: ['in_sitemap=no', 'inlinks=0'] },
          { id: 'unknown', label: 'Not known', rare: true, filters: ['in_sitemap:empty'] },
          { id: 'unknown-links', label: 'Links not counted', rare: true, filters: ['in_sitemap:set', 'inlinks:empty'] },
        ],
      },
      {
        id: 'content-types',
        title: 'Content types',
        kind: 'parts',
        of: [],
        bars: [
          ...valueBars('media_type', [], source.values('media_type', [])),
          { id: 'none', label: 'None stored: a redirect, or no answer', rare: true, filters: ['media_type:empty'] },
        ],
      },
      { id: 'protocols', title: 'Protocols', kind: 'parts', of: [], bars: valueBars('protocol', [], source.values('protocol', []), (value) => value.toUpperCase()) },
      { id: 'hosts', title: 'Hosts', kind: 'ranking', of: [], bars: valueBars('host', [], shownHosts.rows), more: shownHosts.more },
    ],
    notes: [source.hasPages && !found && 'Where the URLs were found is not known: the crawl read no sitemap, or did not finish.'],
  };
}
