/**
 * Getting the pages a run reads: a single page's fetch, and the browser
 * renders of a single page and of a crawl's pages.
 */
import {
  closeBrowser,
  fetchPage,
  fetchPageWithPlaywright,
  startPageProblem,
  type PlaywrightFetchResult,
  type RenderOptions,
} from '../crawler/index.js';
import { MAX_RATE_LIMIT_RETRIES, parseRetryAfter, rateLimitedMessage, type PageRenderResult } from '../crawler/crawler.js';
import { fetchStartPage } from '../crawler/start-page.js';
import { renderProblem } from '../render/time-limit.js';
import { AuditError, rethrowIfAborted, throwIfAborted, waitUnlessAborted } from '../shared/errors.js';
import type { AuditContext } from '../types.js';
import type { ResolvedAuditorOptions } from './auditor-options.js';
import { parseHtml } from '../pages/parse-html.js';

/** Fetch the page of a single-page audit; throws when its answer is not a page to score */
export async function fetchSinglePage(
  url: string,
  options: Pick<ResolvedAuditorOptions, 'timeout' | 'signal' | 'maxRetryAfterMs'>
): ReturnType<typeof fetchPage> {
  // Fetch the page, recording the redirect hops so redirect-loop and
  // redirect-broken have a chain to read. A rate limit is retried the way a
  // crawl retries it: it says nothing about the page.
  const ask = () =>
    fetchPage(url, options.timeout, {
      trackRedirects: true,
      ...(options.signal && { signal: options.signal }),
    });
  let fetchResult = await fetchStartPage(ask, options.signal && { signal: options.signal });
  for (let attempt = 1; fetchResult.statusCode === 429 || fetchResult.statusCode === 503; attempt++) {
    const requested = parseRetryAfter(fetchResult.headers['retry-after']);
    if (attempt > MAX_RATE_LIMIT_RETRIES) {
      throw new AuditError(
        'rate-limited',
        rateLimitedMessage(new URL(url).host, fetchResult.statusCode, requested !== null ? Math.round(requested / 1000) : null)
      );
    }
    const waitMs = Math.min(requested ?? 5000 * 2 ** (attempt - 1), options.maxRetryAfterMs);
    await waitUnlessAborted(waitMs, options.signal);
    throwIfAborted(options.signal);
    fetchResult = await ask();
  }

  // Refuse to score something that is not an auditable page
  const problem = startPageProblem(url, fetchResult);
  if (problem) throw problem;
  return fetchResult;
}

/** What the browser saw of one page; what it could not see is absent, or named as a problem */
export interface SinglePageRender
  extends Pick<AuditContext, 'mobileHtml' | 'mobile$' | 'mobileProbes' | 'renderProblem' | 'mobileRenderProblem'> {
  render?: PlaywrightFetchResult;
}

/** Render the page of a single-page audit, for Core Web Vitals and the rendered DOM */
export async function renderSinglePage(
  url: string,
  options: Pick<
    ResolvedAuditorOptions,
    'timeout' | 'signal' | 'browserFetcher' | 'simulateInteraction' | 'mobileParity' | 'renderTimeoutMs'
  >
): Promise<SinglePageRender> {
  const rendered: SinglePageRender = {};
  const fetcher = options.browserFetcher ?? fetchPageWithPlaywright;
  try {
    rendered.render = await fetcher(url, options.timeout, {
      simulateInteraction: options.simulateInteraction,
      ...renderLimit(options),
      ...(options.signal && { signal: options.signal }),
    });

    // Mobile-first parity: a second render at a mobile viewport, while the
    // shared browser is still open. Uses the real Playwright renderer
    // directly because a custom browserFetcher has no mobile mode.
    if (options.mobileParity) {
      try {
        const mobileResult = await fetchPageWithPlaywright(url, options.timeout, {
          mobile: true,
          ...renderLimit(options),
          ...(options.signal && { signal: options.signal }),
        });
        if (mobileResult.html) {
          rendered.mobileHtml = mobileResult.html;
          rendered.mobile$ = parseHtml(mobileResult.html);
        }
        // The phone-layout probes run in this render only; the
        // mobile-friendly rules read them instead of guessing from source
        if (mobileResult.probes) rendered.mobileProbes = mobileResult.probes;
      } catch (error) {
        rethrowIfAborted(error, options.signal);
        // Mobile render failed; parity rules report unmeasured
        rendered.mobileRenderProblem = renderProblem(error, options.timeout);
      }
    }
  } catch (error) {
    rethrowIfAborted(error, options.signal);
    // The render failed: the page is scored from its HTML
    rendered.renderProblem = renderProblem(error, options.timeout);
  } finally {
    // Clean up Playwright browser (only when not using an injected fetcher)
    if (!options.browserFetcher) {
      await closeBrowser();
    }
  }
  return rendered;
}

/** The render of a crawl's pages; a render that fails leaves the page to be scored from its HTML */
export function crawlRenderer(
  options: Pick<ResolvedAuditorOptions, 'timeout' | 'signal' | 'browserFetcher' | 'phoneLayout' | 'renderTimeoutMs'>
): (pageUrl: string) => Promise<PageRenderResult> {
  const fetcher = options.browserFetcher ?? fetchPageWithPlaywright;
  return async (pageUrl) => {
    try {
      // Passed through whole: picking fields here is how `html` was once
      // dropped, and every JS-rendering rule reported "rendered DOM not
      // available" on every page of every crawl
      return await fetcher(pageUrl, options.timeout, {
        ...renderLimit(options),
        ...(options.phoneLayout && { phoneLayout: true }),
        ...(options.signal && { signal: options.signal }),
      });
    } catch (error) {
      rethrowIfAborted(error, options.signal);
      return { cwv: {}, problem: renderProblem(error, options.timeout) };
    }
  };
}

/** `renderTimeoutMs` as a render takes it; left out, the render's own default applies */
function renderLimit(options: Pick<ResolvedAuditorOptions, 'renderTimeoutMs'>): Pick<RenderOptions, 'timeLimitMs'> {
  return options.renderTimeoutMs !== undefined ? { timeLimitMs: options.renderTimeoutMs } : {};
}
