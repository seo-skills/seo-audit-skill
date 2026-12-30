/**
 * Stores one audit's HTML while its pages are scored.
 *
 * Each page is compressed and written as it comes, so nothing waits in
 * memory; only when another process holds the file's write lock do a few
 * compressed pages wait for the next write. Losing HTML never costs the run
 * its audit: a store that cannot be written stops taking pages, and says so
 * in {@link HtmlRecorder.problem}.
 */
import type { PageHtml } from '../audit/audit-recorder.js';
import type { HtmlPolicy, HtmlStore, PreparedDocument } from './html-store.js';
import { stripUserinfo } from '../crawler/url-filter.js';
import { isBusy, withBusyRetry, type BusyRetryOptions } from './busy.js';

/** Pages that may wait for a locked file, compressed: about 2 MB */
const MAX_WAITING = 50;
/** What a page takes beside its documents, rounded up: rows, indexes, half-full database pages */
const ROW_BYTES = 16 * 1024;

interface WaitingPage {
  url: string;
  source: PreparedDocument;
  rendered?: PreparedDocument;
}

/**
 * What the per-site limit counts together: the crawls of a site, and apart
 * from them the single-page audits of one address, so that auditing one page
 * again and again never costs a crawl its HTML.
 */
export function htmlSeries(url: string, crawl: boolean): string {
  try {
    const parsed = new URL(stripUserinfo(url));
    return crawl ? `site ${parsed.host}` : `page ${parsed.href}`;
  } catch {
    return `${crawl ? 'site' : 'page'} ${url}`;
  }
}

export class HtmlRecorder {
  /** Why pages stopped being stored; undefined while they are */
  problem: string | undefined;
  private waiting: WaitingPage[] = [];

  private constructor(
    private readonly store: HtmlStore,
    private readonly policy: HtmlPolicy,
    private readonly crawlId: number,
    private readonly retry?: BusyRetryOptions
  ) {}

  /** @returns undefined when the policy says no, or the store cannot be written */
  static begin(
    store: HtmlStore,
    policy: HtmlPolicy,
    audit: { auditId: string; url: string; crawl: boolean },
    retry?: BusyRetryOptions
  ): HtmlRecorder | undefined {
    if (!policy.save) return undefined;
    try {
      const id = withBusyRetry(() => store.begin(audit.auditId, htmlSeries(audit.url, audit.crawl)), retry);
      return new HtmlRecorder(store, policy, id, retry);
    } catch {
      return undefined;
    }
  }

  /** Store a page. `read` is only called when it will be. */
  add(url: string, read: () => PageHtml): void {
    if (this.problem !== undefined) return;
    try {
      const html = read();
      const prepared = (whole: boolean): WaitingPage => ({
        url: stripUserinfo(url),
        source: this.store.prepare(html.source, whole),
        ...(this.policy.rendered && html.rendered !== undefined && { rendered: this.store.prepare(html.rendered, whole) }),
      });
      this.writeWaiting();
      if (this.problem !== undefined) return;
      const locked = this.waiting.length > 0;
      const outcome = locked ? 'locked' : this.write(prepared(false));
      if (outcome === 'written') return;
      // The file is locked, or a document counted on was just removed: the
      // page needs its own copy
      this.waiting.push(prepared(true));
      if (outcome === 'missing') this.writeWaiting();
    } catch (error) {
      this.failed(error);
    }
  }

  private writeWaiting(): void {
    while (this.waiting.length > 0) {
      if (this.write(this.waiting[0]!) === 'locked') {
        if (this.waiting.length > MAX_WAITING) throw new Error('html.db stayed locked');
        return;
      }
      this.waiting.shift();
    }
  }

  private write(page: WaitingPage): 'written' | 'locked' | 'missing' {
    try {
      const bytes = page.source.bytes.length + (page.rendered?.bytes.length ?? 0);
      if (!this.store.makeRoom(bytes + ROW_BYTES, this.policy.maxBytes, this.crawlId)) {
        this.failed(new Error('the storage limit was reached ([storage] html_max_mb)'));
        return 'written';
      }
      return this.store.write(this.crawlId, page.url, page.source, page.rendered) ? 'written' : 'missing';
    } catch (error) {
      if (isBusy(error)) return 'locked';
      throw error;
    }
  }

  private failed(error: unknown): void {
    this.problem = error instanceof Error ? error.message : String(error);
    this.waiting = [];
    try {
      withBusyRetry(() => this.store.markIncomplete(this.crawlId), this.retry);
    } catch {
      // Nothing can be written there, this included
    }
  }

  /**
   * The audit ended: write what waits, then apply the limits.
   *
   * @param auditId - The id it was stored under, when that is another one
   */
  finish(auditId?: string): void {
    try {
      withBusyRetry(() => {
        this.writeWaiting();
        if (this.waiting.length > 0) throw Object.assign(new Error('html.db is locked'), { code: 'SQLITE_BUSY' });
      }, this.retry);
      if (auditId !== undefined) withBusyRetry(() => this.store.rename(this.crawlId, auditId), this.retry);
    } catch (error) {
      this.failed(error);
    }
    this.prune();
  }

  private prune(): void {
    try {
      withBusyRetry(() => this.store.prune(this.policy, this.crawlId), this.retry);
    } catch {
      // The limits are applied again when the next audit ends
    }
  }
}
