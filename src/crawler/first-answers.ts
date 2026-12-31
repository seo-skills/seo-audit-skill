/**
 * What each exact URL a crawl requested or checked answered first; see
 * `SiteContext.formStatus`.
 */
import type { UrlObservation } from '../types.js';
import type { UrlFailure, UrlService } from '../net/url-service.js';
import type { FetchResult } from './fetcher.js';
import { headerFields } from './site-page-info.js';

export class FirstAnswers {
  /** Handed to the site graph as it is, so a new crawl starts a new one */
  byUrl = new Map<string, UrlObservation>();

  /** @param urlService - The run's request service, told each answer when there is one */
  constructor(private readonly urlService: UrlService | undefined) {}

  reset(): void {
    this.byUrl = new Map();
  }

  /** Forget that a URL gave no answer, once it was asked again: that request's outcome is recorded next */
  forget(url: string): void {
    this.byUrl.delete(url);
    this.urlService?.forgetFirstHop(url);
  }

  has(url: string): boolean {
    return this.byUrl.has(url);
  }

  /**
   * Record what an exact URL answered first; the first observation stands.
   * The run's request service learns it too, so a rule that walks the URL's
   * redirects later reads this answer instead of asking again.
   */
  observe(url: string, observation: UrlObservation, headers?: Record<string, string>): void {
    if (this.byUrl.has(url)) return;
    this.byUrl.set(url, observation);
    this.urlService?.recordFirstHop(url, {
      status: observation.status,
      ...(observation.location !== undefined && { location: observation.location }),
      ...(observation.failure !== undefined && { failure: observation.failure as UrlFailure }),
      ...(observation.rateLimited && { rateLimited: true }),
      ...(headers && { headers }),
    });
  }

  /**
   * Record a content fetch: each hop of its redirect chain is what that exact
   * URL answered first, so a form the fetch passed through (`/a/` reached
   * from `/a`) needs no check of its own. The requested form also keeps the
   * status the fetch ended on (`finalStatus`; 0 when it reached no page).
   */
  observeFetch(url: string, fetchResult: FetchResult, finalStatus: number): void {
    const chain = fetchResult.redirectChain ?? [];
    if (chain.length === 0) {
      this.observe(url, { status: fetchResult.statusCode, finalStatus, ...headerFields(fetchResult.headers) }, fetchResult.headers);
      return;
    }
    chain.forEach((hop, index) => {
      const next = chain[index + 1];
      const last = index === chain.length - 1 && !fetchResult.redirectFailure;
      this.observe(
        hop.url,
        {
          status: hop.statusCode,
          ...(next && { location: next.url }),
          ...(hop.url === url && { finalStatus }),
          ...(last && headerFields(fetchResult.headers)),
        },
        last ? fetchResult.headers : undefined
      );
    });
    // A chain that does not start at the requested URL (never expected)
    this.observe(url, { status: chain[0].statusCode, finalStatus });
  }
}
