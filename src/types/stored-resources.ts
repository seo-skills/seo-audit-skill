/**
 * What an audit keeps of the files its pages loaded: `extras.resources`, made
 * by `summarizeResources` (`src/site/resources.ts`).
 */
import type { ResourceTypeTotals } from './render.js';

/** Why a file is listed in the stored summary */
export type ResourceFlag =
  | 'error-status'
  | 'redirected'
  | 'over-2mb'
  | 'uncompressed'
  | 'short-cache'
  | 'private-cache'
  | 'http1';

/** One page's totals in the stored summary */
export interface StoredPageResources extends ResourceTypeTotals {
  url: string;
  failedRequests: number;
  /** Rows past the per-page cap, counted in the totals but not flagged */
  droppedRows: number;
}

/** One flagged file in the stored summary, listed once however many pages load it */
export interface StoredFlaggedResource {
  url: string;
  type: string;
  status: number;
  transferBytes?: number;
  decodedBytes?: number;
  protocol?: string;
  flags: ResourceFlag[];
  /** Pages that loaded it, and the first of them */
  pages: number;
  firstPage: string;
}

/**
 * The audit's resource summary, as stored in `extras.resources`: audit-wide
 * totals first, then each page's totals, then flagged files, until the byte
 * budget is spent. What did not fit is counted, never silently lost.
 */
export interface StoredResources {
  /** Pages whose render reported a ledger */
  pages: number;
  totals: ResourceTypeTotals;
  byType: Record<string, ResourceTypeTotals>;
  failedRequests: number;
  pageTotals: StoredPageResources[];
  flagged: StoredFlaggedResource[];
  /**
   * Page rows left out, and flagged files left out (each file once, however
   * many pages loaded it)
   */
  dropped: { pageTotals: number; flagged: number };
  budgetBytes: number;
}
