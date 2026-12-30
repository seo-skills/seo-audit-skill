import type { Page } from 'playwright';
import type { AssetInfo, ResourceLedger, ResourceTypeTotals } from '../types.js';

/**
 * Every request a render makes, counted by the browser's own network layer.
 *
 * Playwright's response events give a status and headers, but no byte
 * counts and no protocol; Resource Timing gives sizes only for same-origin
 * files or those sent with `Timing-Allow-Origin`. Chromium's DevTools
 * protocol reports all of it for every request, so one session on the page
 * listens and folds the events into per-request facts:
 *
 * - transfer size: `loadingFinished.encodedDataLength`, the bytes received
 *   including headers (what `request.sizes()` adds up to);
 * - decoded size: the sum of `dataReceived.dataLength`, the body after
 *   content decoding, counted as it streams in, so no body is ever held;
 * - protocol: `responseReceived.response.protocol`.
 *
 * Totals are kept for every request; per-URL facts only annotate the rows the
 * asset collector keeps (`collectAssets`, capped), so the cap on rows never
 * shrinks the totals.
 *
 * The session sees the page and the frames on its own site. Chrome runs a
 * frame from another site, and each web worker, as a target of its own that
 * this session does not see: their requests are left out of the totals, and
 * their rows, which Playwright reports, carry no sizes or protocol. (Their
 * frame's own document request is the page's, and is counted.)
 */

/** Origins kept for the unused-preconnect check; a page reaching more is unusual */
const MAX_ORIGINS = 200;

interface Entry {
  url: string;
  type: string;
  /** Bytes of redirect hops' responses, added to the final transfer size */
  redirectBytes: number;
  decodedBytes: number;
  transferBytes?: number;
  protocol?: string;
  status?: number;
  failed: boolean;
  finished: boolean;
  /** Asked for, or redirected to, a `/favicon.ico` URL */
  favicon: boolean;
}

/** The parts of the DevTools events this module reads */
export interface RequestWillBeSent {
  requestId: string;
  type?: string;
  request: { url: string };
  redirectResponse?: { encodedDataLength?: number };
}
export interface ResponseReceived {
  requestId: string;
  type?: string;
  response: { url: string; status: number; protocol?: string };
}
export interface DataReceived {
  requestId: string;
  dataLength: number;
}
export interface LoadingFinished {
  requestId: string;
  encodedDataLength: number;
}
export interface LoadingFailed {
  requestId: string;
}

/** Facts for one URL, to annotate an asset row */
export interface UrlFacts {
  transferBytes?: number;
  decodedBytes?: number;
  protocol?: string;
}

function isHttp(url: string): boolean {
  return url.startsWith('http://') || url.startsWith('https://');
}

/**
 * Chrome asks for `/favicon.ico` on its own when a page declares no icon,
 * and Playwright reports no event for any request to a URL ending that way
 * (nor for the requests it redirects to). Such a request is never a row
 * and never a listed failure, so the failure count leaves it out too; its
 * bytes still count in the totals.
 */
function isFaviconUrl(url: string): boolean {
  return url.endsWith('/favicon.ico');
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** Protocol names as Resource Timing spells them; DevTools says 'h3' or 'http/1.1' already, and sometimes 'h3-29' */
function normalizeProtocol(protocol: string | undefined): string | undefined {
  if (!protocol) return undefined;
  const lower = protocol.toLowerCase();
  if (lower.startsWith('h3')) return 'h3';
  return lower;
}

/**
 * Folds network events into the ledger. Pure: fed by `attachNetworkLedger`
 * on a live page, and by tests with hand-written events.
 */
export class NetworkLedger {
  private readonly entries = new Map<string, Entry>();
  private readonly origins = new Set<string>();
  private originsTruncated = false;
  /** The first document request is the page itself */
  private documentId: string | undefined;

  requestWillBeSent(event: RequestWillBeSent): void {
    const url = event.request.url;
    if (!isHttp(url)) return;
    const origin = originOf(url);
    if (origin && !this.origins.has(origin)) {
      if (this.origins.size < MAX_ORIGINS) this.origins.add(origin);
      else this.originsTruncated = true;
    }
    const type = (event.type ?? 'other').toLowerCase();
    const existing = this.entries.get(event.requestId);
    if (existing) {
      // A redirect reuses the request id: the hop's response bytes count, the
      // request moves on to the new URL
      existing.redirectBytes += event.redirectResponse?.encodedDataLength ?? 0;
      existing.url = url;
      existing.favicon ||= isFaviconUrl(url);
      return;
    }
    if (type === 'document' && this.documentId === undefined) this.documentId = event.requestId;
    this.entries.set(event.requestId, {
      url,
      type,
      redirectBytes: 0,
      decodedBytes: 0,
      failed: false,
      finished: false,
      favicon: isFaviconUrl(url),
    });
  }

  responseReceived(event: ResponseReceived): void {
    const entry = this.entries.get(event.requestId);
    if (!entry) return;
    entry.url = event.response.url || entry.url;
    entry.status = event.response.status;
    entry.protocol = normalizeProtocol(event.response.protocol);
    if (event.type) entry.type = event.type.toLowerCase();
  }

  dataReceived(event: DataReceived): void {
    const entry = this.entries.get(event.requestId);
    if (entry) entry.decodedBytes += event.dataLength;
  }

  loadingFinished(event: LoadingFinished): void {
    const entry = this.entries.get(event.requestId);
    if (!entry) return;
    entry.finished = true;
    entry.transferBytes = entry.redirectBytes + event.encodedDataLength;
  }

  loadingFailed(event: LoadingFailed): void {
    const entry = this.entries.get(event.requestId);
    if (entry) entry.failed = true;
  }

  /**
   * The ledger so far, and the facts per URL for annotating asset rows.
   *
   * The row counts come from the asset collector, which alone knows which
   * responses became rows: a redirect hop it keeps is one request here, a
   * frame from another site sends it rows this session never sees.
   *
   * @param keptRows - How many subresource rows the asset collector kept
   * @param droppedRows - How many it left out past its cap
   * @param refused - True for a URL the run's network policy did not let the
   *   browser request: not sent, so not one of the page's failed requests
   */
  result(keptRows: number, droppedRows = 0, refused?: (url: string) => boolean): { ledger: ResourceLedger; byUrl: Map<string, UrlFacts> } {
    const totals: ResourceTypeTotals = { requests: 0, transferBytes: 0, decodedBytes: 0 };
    const byType: Record<string, ResourceTypeTotals> = {};
    const byUrl = new Map<string, UrlFacts>();
    let failedRequests = 0;
    let document: ResourceLedger['document'];

    for (const [id, entry] of this.entries) {
      const typeTotals = (byType[entry.type] ??= { requests: 0, transferBytes: 0, decodedBytes: 0 });
      totals.requests++;
      typeTotals.requests++;
      // Bytes still count for a request that failed mid-body
      const transfer = entry.transferBytes ?? (entry.failed ? entry.redirectBytes : undefined);
      if (transfer !== undefined) {
        totals.transferBytes += transfer;
        typeTotals.transferBytes += transfer;
      }
      // A finished request with no data events had an empty body
      const decoded = entry.finished ? entry.decodedBytes : undefined;
      if (decoded !== undefined) {
        totals.decodedBytes += decoded;
        typeTotals.decodedBytes += decoded;
      }

      const facts: UrlFacts = {
        ...(transfer !== undefined && { transferBytes: transfer }),
        ...(decoded !== undefined && { decodedBytes: decoded }),
        ...(entry.protocol && { protocol: entry.protocol }),
      };
      if (id === this.documentId) {
        document = { url: entry.url, ...facts };
        continue;
      }
      // Playwright never reports CORS preflights: a failed preflight fails the
      // request it guarded, which is counted, so it is not a failure of its own
      if (entry.type === 'preflight') continue;
      // As the diagnostics count them: a frame's document reports its own
      // status, and a favicon request is not reported at all
      const failed = entry.failed || (entry.status !== undefined && entry.status >= 400 && entry.type !== 'document');
      if (failed && !entry.favicon && !(entry.failed && refused?.(entry.url))) failedRequests++;
      // One URL requested twice (a preload, then its use from the preload
      // cache) splits its bytes between the requests: keep the larger counts
      byUrl.set(entry.url, mergeFacts(byUrl.get(entry.url), facts));
    }

    return {
      ledger: {
        totals,
        byType,
        failedRequests,
        origins: [...this.origins],
        ...(this.originsTruncated && { originsTruncated: true }),
        ...(document && { document }),
        rows: keptRows,
        droppedRows,
      },
      byUrl,
    };
  }
}

function larger(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
}

function mergeFacts(previous: UrlFacts | undefined, next: UrlFacts): UrlFacts {
  if (!previous) return next;
  const transferBytes = larger(previous.transferBytes, next.transferBytes);
  const decodedBytes = larger(previous.decodedBytes, next.decodedBytes);
  const protocol = next.protocol ?? previous.protocol;
  return {
    ...(transferBytes !== undefined && { transferBytes }),
    ...(decodedBytes !== undefined && { decodedBytes }),
    ...(protocol && { protocol }),
  };
}

/**
 * Copy each URL's sizes and protocol onto the asset rows.
 *
 * @param assets - Rows from `collectAssets`
 * @param byUrl - Facts from `NetworkLedger.result`
 */
export function annotateAssets(assets: AssetInfo[], byUrl: Map<string, UrlFacts>): void {
  for (const asset of assets) {
    const facts = byUrl.get(asset.url);
    if (!facts) continue;
    if (facts.transferBytes !== undefined) asset.transferBytes = facts.transferBytes;
    if (facts.decodedBytes !== undefined) asset.decodedBytes = facts.decodedBytes;
    if (facts.protocol) asset.protocol = facts.protocol;
  }
}

/**
 * Start counting a page's requests. Must run before navigation.
 *
 * Returns null when the browser offers no DevTools session (not Chromium);
 * the render then carries no ledger and the rules fall back to headers.
 *
 * @param page - The page about to be navigated
 */
export async function attachNetworkLedger(page: Page): Promise<NetworkLedger | null> {
  let session;
  try {
    session = await page.context().newCDPSession(page);
    // Each session with the Network domain on keeps its own copy of response
    // bodies it may be asked for (fetch and XHR answers; scripts and images
    // are read from the page's cache). The ledger never asks: keep none, or
    // a heavy page holds them twice
    await session.send('Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0 });
  } catch {
    return null;
  }
  const ledger = new NetworkLedger();
  session.on('Network.requestWillBeSent', (event) => ledger.requestWillBeSent(event as RequestWillBeSent));
  session.on('Network.responseReceived', (event) => ledger.responseReceived(event as ResponseReceived));
  session.on('Network.dataReceived', (event) => ledger.dataReceived(event));
  session.on('Network.loadingFinished', (event) => ledger.loadingFinished(event));
  session.on('Network.loadingFailed', (event) => ledger.loadingFailed(event));
  return ledger;
}
