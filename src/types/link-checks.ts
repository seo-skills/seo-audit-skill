/**
 * What the run's checks of external links and images found.
 */
import type { UrlInfo } from './url-requests.js';

/** Every external link of the run, each target asked once */
export interface ExternalLinkCheck {
  /** `false` when `[external_links] enabled = false`: nothing was requested */
  enabled: boolean;
  /** Target URL (no fragment) to its answer */
  results: Map<string, UrlInfo>;
  /** Targets the budget did not reach: never counted either way */
  notChecked: Set<string>;
  /** Those of `notChecked` the time limit left out; the rest were over the number one run checks */
  outOfTime?: ReadonlySet<string>;
  /** Target URL to the pages that link to it, in page order */
  linkedFrom: Map<string, string[]>;
}

/** The run-level list a report shows */
export interface ExternalLinksExtras {
  checked: number;
  broken: number;
  couldNotVerify: number;
  notChecked: number;
  /** Those of `notChecked` the time limit left out; absent when none */
  outOfTime?: number;
  /** Answered from the persisted link cache */
  fromCache: number;
  brokenTargets: Array<{ url: string; status: number; reason: string; linkedFrom: string[]; linkedFromCount: number }>;
  unverifiedTargets: Array<{ url: string; status: number; reason: string; linkedFromCount: number }>;
}

/** The broken links of a site to itself, by the URL they lead to, on most pages first */
export interface BrokenInternalLinks {
  /** Broken URLs in all: `targets` has the first 50 */
  total: number;
  targets: Array<{
    url: string;
    /** What it answered, in words */
    reason: string;
    /** The first three pages that link to it, name it as canonical or redirect to it; none when only its own page does */
    pages: string[];
    /** Those pages in all */
    pageCount: number;
  }>;
}

/** Every image of the run, each file asked once */
export interface ImageCheck {
  /** Image URL (no fragment) to its answer */
  results: Map<string, UrlInfo>;
  /** Images past a page's limit or the run's budget: never counted either way */
  notChecked: Set<string>;
  /** Images that load, whose HEAD states no size and whose GET was not answered: whether the server states one is not known */
  sizeNotAsked?: Set<string>;
}
