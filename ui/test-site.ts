/**
 * For tests: a small site whose stored audits have two of everything the page
 * panel and the views beside it can list, filter, sort, compare or say, so
 * that a test which leaves one of them out or the wrong way round is not green
 * by chance.
 */
import type { PageLink, LinkTarget } from '../src/site/page-links.js';
import type { AuditFiles } from '../src/site/file-records.js';
import type { PageRecord } from '../src/site/page-record.js';
import type { SiteFiles } from '../src/storage/audits-db/site-files.js';
import { HtmlRecorder } from '../src/storage/html-recorder.js';
import { saveAuditToDatabase } from '../src/storage/save-audit.js';
import type { AuditRunOptions } from '../src/storage/types.js';
import type { AuditsDatabase } from '../src/storage/audits-db/index.js';
import { makeAuditResult, type RuleSpec } from '../src/storage/audits-db/test-fixtures.js';
import { headlineOf } from '../src/reporters/fix-brief.js';
import { getFixSuggestion } from '../src/reporters/fix-suggestions.js';

/** What the fix queue calls a check's issue; the checks of these tests have their id as their name */
export const called = (ruleId: string): string => headlineOf(getFixSuggestion(ruleId), ruleId);

export const pageRecord = (position: number, url: string, more: Partial<PageRecord> = {}): PageRecord => ({
  position, url, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null, contentType: 'text/html', depth: position ? 1 : 0,
  indexability: 'indexable', indexabilityReason: null, nofollow: false, title: `Page ${position}`, description: null, h1: null, canonical: null, lang: 'en', pageKind: null, wordCount: 400,
  responseMs: 100, sizeBytes: 2000, images: 0, inlinks: 0, outlinks: 0, externalLinks: 0, inSitemap: null, contentHash: null, mainHash: null, render: 'off', lcpMs: null, cls: null, inpMs: null,
  fcpMs: null, ttfbMs: null, tbtMs: null, domNodes: 10, metrics: {}, ...more,
});
export const pageLink = (url: string, anchor: string, more: Partial<PageLink> = {}): PageLink => ({ url, internal: true, type: 'link', anchor, nofollow: false, sponsored: false, ugc: false, navigation: false, ...more });
export const linkTarget = (url: string, more: Partial<LinkTarget> = {}): LinkTarget => ({ url, internal: true, page: null, check: 'ok', status: 200, redirectsTo: null, reason: null, ...more });

export interface StoredSite {
  site: string;
  /** Of November 2026 */
  day: number;
  /** In crawl order; their positions follow from it */
  pages: ReadonlyArray<[url: string, more?: Partial<PageRecord>]>;
  rules: RuleSpec;
  advisory?: readonly string[];
  /** Of a check in its category, where it is not 1 */
  weights?: Record<string, number>;
  /** By the address of the page they are on */
  links?: Record<string, PageLink[]>;
  /** `page` is filled in for those that are a page of the audit */
  targets?: LinkTarget[];
  html?: Record<string, { source: string; rendered?: string }>;
  files?: SiteFiles;
  /** The images, scripts and stylesheets of the pages, by their positions */
  used?: AuditFiles;
  linkScores?: Record<string, number>;
  /** What a check found on a page, beside its message: by the check's id, then the page */
  details?: Record<string, Record<string, Record<string, unknown>>>;
  run?: AuditRunOptions;
  engine?: string;
  status?: 'completed' | 'interrupted' | 'running';
}

/** Stores an audit as a crawl does, and gives its id */
export function store(db: AuditsDatabase, { site, day, pages, rules, advisory = [], weights = {}, links, targets = [], html, files, used, linkScores, details = {}, run, engine, status = 'completed' }: StoredSite): string {
  const result = makeAuditResult(site, rules);
  for (const category of result.categoryResults) {
    for (const one of category.results) {
      if (advisory.includes(one.ruleId)) one.advisory = true;
      const found = details[one.ruleId]?.[(one.details as { pageUrl: string }).pageUrl];
      if (found) one.details = { ...one.details, ...found };
      if (one.weight !== 0) one.weight = weights[one.ruleId] ?? 1;
    }
  }
  if (linkScores) result.extras = { ...result.extras, linkScores };
  const at = new Map(pages.map(([url], i) => [url, i]));
  const { auditId } = saveAuditToDatabase(result, {
    db,
    pages: pages.map(([url, more], i) => pageRecord(i, url, more)),
    ...(files && { site: files }),
    ...(used && { files: used }),
    ...(run && { run }),
    ...(links && {
      links: {
        pages: new Map(pages.map(([url], i) => [i, links[url] ?? []])),
        targets: targets.map((target) => ({ ...target, page: at.get(target.url) ?? null })),
      },
    }),
  });
  if (html) {
    const recorder = HtmlRecorder.begin(db.html, { save: true, rendered: true, crawlsPerSite: 9, maxBytes: 1024 ** 3 }, { auditId, url: site, crawl: true })!;
    for (const [url, one] of Object.entries(html)) recorder.add(url, () => one);
    recorder.finish();
  }
  db.getDb().prepare('UPDATE audits SET started_at = ?, status = ?, pages_audited = ? WHERE audit_id = ?').run(startOf(day), status, pages.length, auditId);
  if (engine) db.getDb().prepare('UPDATE audits SET engine_version = ? WHERE audit_id = ?').run(engine, auditId);
  return auditId;
}
export const startOf = (day: number) => `2026-11-${String(day).padStart(2, '0')}T10:00:00.000Z`;
