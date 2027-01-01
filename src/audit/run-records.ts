/**
 * What a run keeps about each page, and hands to its recorder: the page's
 * row, its links and its HTML. No page's document is held here.
 */
import type { AuditContext, CategoryResult, FileCheck, PageMetrics, SiteContext } from '../types.js';
import type { CrawledPage } from '../crawler/index.js';
import type { UrlService } from '../net/url-service.js';
import { collectMetrics, pageMetricsOf } from '../pages/page-metrics.js';
import { isListed } from '../scoring/rule-tally.js';
import { isHiddenMailUrl, restoresHiddenMail } from '../site/hidden-mail.js';
import { FileRecords, type AuditFiles, type UsedFile } from '../site/file-records.js';
import { linksOfPage, resolveLinkTargets, type AuditLinks, type PageLink } from '../site/page-links.js';
import type { PageRecord } from '../site/page-record.js';
import type { AuditRecorder } from './audit-recorder.js';
import type { ResolvedAuditorOptions } from './auditor-options.js';
import { htmlOf } from './page-context.js';
import type { ResultLedger } from './result-ledger.js';

export class RunRecords {
  /** What the run recorded about each page, by position */
  private readonly records: PageRecord[] = [];
  /** Every distinct URL the run's pages link to, and whether it is the site's own */
  private readonly linkedUrls = new Map<string, boolean>();
  /** Mail addresses Cloudflare hid, linked on a page without the script that restores them */
  private readonly unrestoredMail = new Set<string>();
  private readonly keptLinks = new Map<number, PageLink[]>();
  private settledLinks: AuditLinks | undefined;
  private readonly fileRecords = new FileRecords();
  private readonly keptFiles = new Map<number, UsedFile[]>();
  private settledFiles: AuditFiles | undefined;

  constructor(private readonly options: Pick<ResolvedAuditorOptions, 'recorder' | 'keepLinks'>) {}

  /**
   * Count a page's results, and hand the page to the recorder when there is one.
   *
   * @param first - The page, on the first of its visits: its links and files go with it
   */
  keepResults(ledger: ResultLedger, position: number, results: CategoryResult[], describe: () => PageRecord, first?: CrawledPage): void {
    for (const category of results) ledger.add(position, category.categoryId, category.results);
    this.recordPage(
      { ...describe(), metrics: collectMetrics(results.flatMap((category) => category.results)) },
      results.map(({ categoryId, results: ran }) => ({
        categoryId,
        results: ran.filter(isListed),
        tallies: ran.map((result) => ledger.tally(categoryId, result.ruleId)!),
      })),
      first
    );
  }

  recordPage(page: PageRecord, categories: Parameters<AuditRecorder['page']>[1], first?: CrawledPage): void {
    // A page scored during the crawl comes twice; its second visit adds readings
    const metrics = { ...this.records[page.position]?.metrics, ...page.metrics };
    const described = { ...page, domNodes: metrics['dom_nodes'] ?? null };
    this.records[page.position] = { ...described, metrics };
    const { recorder, keepLinks } = this.options;
    const links = first && (recorder || keepLinks) ? this.takeLinks(first, described) : undefined;
    if (links && keepLinks) this.keptLinks.set(page.position, links);
    const files = first && (recorder || keepLinks) ? this.takeFiles(first, described) : undefined;
    if (files && keepLinks) this.keptFiles.set(page.position, files);
    recorder?.page(described, categories, links, files);
  }

  /** Keep the page of a single-page audit with its links and files, which go to no recorder */
  keepOnlyPage(page: CrawledPage, record: PageRecord): void {
    this.records[0] = record;
    this.keptLinks.set(0, this.takeLinks(page, record));
    this.keptFiles.set(0, this.takeFiles(page, record));
  }

  /** The files of a page read for the first time: none for a URL that gave no page of its own */
  private takeFiles(page: CrawledPage, record: PageRecord): UsedFile[] {
    return record.state === 'audited' && page.context ? this.fileRecords.take(page.context) : [];
  }

  /** The links of a page read for the first time, their URLs noted for `settleLinks` */
  private takeLinks(page: CrawledPage, record: PageRecord): PageLink[] {
    const links = linksOfPage(page.error || page.offHost || record.state === 'redirect' ? undefined : page.context, record);
    for (const { url, internal } of links) if (!this.linkedUrls.has(url)) this.linkedUrls.set(url, internal);
    const unrestored = links.filter(({ url }) => isHiddenMailUrl(url));
    if (unrestored.length > 0 && !restoresHiddenMail(page.context.$)) for (const { url } of unrestored) this.unrestoredMail.add(url);
    return links;
  }

  /** Once nothing more is asked: what came of every linked URL, for the recorder or for `links` */
  async settleLinks(
    site: SiteContext | undefined,
    external: AuditContext['externalLinks'],
    service: UrlService | undefined
  ): Promise<void> {
    const { recorder } = this.options;
    if (!recorder?.linkTargets && this.keptLinks.size === 0) return;
    const targets = await resolveLinkTargets(this.linkedUrls, { pages: this.list(), site, service, external, unrestoredMail: this.unrestoredMail });
    recorder?.linkTargets?.(targets);
    if (this.keptLinks.size > 0) this.settledLinks = { pages: this.keptLinks, targets };
  }

  /** Once nothing more is asked: what came of every file, for the recorder or for `files`. Returns how many files of pages could not be listed */
  settleFiles(check: FileCheck | undefined): number {
    const { recorder } = this.options;
    if (!recorder?.files && this.keptFiles.size === 0) return 0;
    const settled = this.fileRecords.settle(check);
    recorder?.files?.(settled.files, settled.leftOut, settled.uncounted);
    if (this.keptFiles.size > 0) this.settledFiles = { pages: this.keptFiles, ...settled };
    return settled.uncounted;
  }

  /** The files of a single-page audit, or of a crawl run with `keepLinks`; a recorder gets a crawl's instead */
  files(): AuditFiles | undefined {
    return this.settledFiles;
  }

  /** The links of a single-page audit, or of a crawl run with `keepLinks`; a recorder gets a crawl's instead */
  links(): AuditLinks | undefined {
    return this.settledLinks;
  }

  /** Hand a page's HTML to the recorder, while the page is open */
  recordHtml(page: CrawledPage): void {
    this.options.recorder?.html?.(page.url, () => htmlOf(page.context));
  }

  /** The numbers the run measured on each page it checked, in crawl order */
  metrics(): PageMetrics[] {
    return this.list().filter((record) => record.state === 'audited').map(pageMetricsOf);
  }

  /** What the run recorded about each page, in crawl order */
  list(): PageRecord[] {
    return this.records.filter((record) => record !== undefined);
  }
}
