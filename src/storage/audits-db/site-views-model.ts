/**
 * The shapes of three views over stored audits: issues by folder, an issue's
 * history, and groups of duplicate pages.
 *
 * Pure, no database: imported by `ui/` as well as the CLI. The queries are in
 * `folders.ts`, `rule-history.ts` and `duplicate-groups.ts`.
 */

// ─── Folders ────────────────────────────────────────────────────────────────

/** Where a URL lies: its host, and the segments of its path */
export interface UrlPlace {
  host: string;
  segments: string[];
}

/**
 * Host and path segments of a URL; null for what is no URL.
 *
 * A trailing slash, a doubled one, the query and the fragment do not count, so
 * `/blog`, `/blog/` and `/blog?page=2` are one place. Case and
 * percent-encoding are kept as the URL has them.
 */
export function placeOf(url: string): UrlPlace | null {
  try {
    const { host, pathname } = new URL(url);
    return host ? { host, segments: pathname.split('/').filter(Boolean) } : null;
  } catch {
    return null;
  }
}

/** A folder as a user writes it: `/blog`, `example.com/blog` or `example.com`. No host means any. */
export function parseFolder(text: string): { host: string | null; segments: string[] } {
  const bare = text.trim().replace(/^https?:\/\//i, '');
  const slash = bare.indexOf('/');
  const host = slash === -1 ? bare : bare.slice(0, slash);
  // As the URL parser writes a path, so that `/ürün` finds `/%C3%BCr%C3%BCn`
  const path = slash === -1 ? '' : bare.slice(slash);
  return { host: host.toLowerCase() || null, segments: placeOf(`https://h${path}`)?.segments ?? [] };
}

/** Whether a URL is the folder's own page or lies anywhere under it */
export function inFolder(url: string, folder: ReturnType<typeof parseFolder>): boolean {
  const place = placeOf(url);
  if (!place || (folder.host !== null && folder.host !== place.host)) return false;
  return folder.segments.every((segment, index) => segment === place.segments[index]);
}

export const FOLDER_SORTS = {
  affected: 'Pages with an issue',
  share: 'Share of checked pages with an issue',
  pages: 'Pages',
  scored_fails: 'Scored fails',
  scored_warnings: 'Scored warnings',
  fails: 'Fails',
  warnings: 'Warnings',
  name: 'Name',
} as const;
export type FolderSort = keyof typeof FOLDER_SORTS;

export interface FolderQuery {
  /** Only what is under this folder: `example.com`, `example.com/blog`, or `/blog` when the audit has one host */
  folder?: string;
  /** Levels of folders below the one asked for. Default 1 with `folder`, else 2: hosts and their first segment. */
  depth?: number;
  /** Count only these checks */
  ruleIds?: readonly string[];
  /** Count only the checks of these categories */
  categories?: readonly string[];
  /** Leave out folders where nothing is affected */
  affected?: boolean;
  /** A {@link FolderSort}, `-` before it for the largest first. Default `-pages`; `-affected` with a check or category. */
  sort?: string;
  /** Most folders in each list; default 50, -1 for all */
  limit?: number;
  /** Skipped in the outermost list only */
  offset?: number;
  /** Checks named per folder; default 5 */
  rules?: number;
}

/** A check with the pages of a folder it is on */
export interface FolderRule {
  ruleId: string;
  ruleName: string;
  /** What it is called as an issue: the headline of its fix. The dashboard's reads add it. */
  issueName?: string;
  categoryId: string;
  /** Reported, never scored */
  advisory: boolean;
  failPages: number;
  warnPages: number;
}

export interface FolderRow {
  host: string;
  /** `/` for the host itself, else `/blog/news`: no slash at the end */
  path: string;
  /** The last segment, decoded for reading; the host for a host */
  name: string;
  /** 0 for a host */
  level: number;
  /** URLs of the crawl here and in every folder below */
  pages: number;
  /** Of those, the ones the checks ran on: a URL that gave no answer is not one */
  checkedPages: number;
  /** URLs in no folder below: the folder's own address, and pages beside its subfolders */
  directPages: number;
  /** Folders directly below */
  folders: number;
  /** Pages with a fail or a warning */
  affectedPages: number;
  failPages: number;
  warnPages: number;
  /** Failed and warned checks, summed over the pages, advisory ones too */
  fails: number;
  warnings: number;
  /** Those that count for the score */
  scoredFails: number;
  scoredWarnings: number;
  /** Those of advisory checks: reported, never scored */
  advisoryFails: number;
  advisoryWarnings: number;
  /** The checks on the most pages, most first */
  topRules: FolderRule[];
  /** Folders directly below, at most `limit`; null when that level was not asked for */
  children: FolderRow[] | null;
}

// ─── History ────────────────────────────────────────────────────────────────

export interface RuleHistoryQuery {
  /** Only these checks. Default: every check of the audit asked for. */
  ruleIds?: readonly string[];
  categories?: readonly string[];
  /** Only checks with an issue in one of the audits */
  affected?: boolean;
  /** Most audits, the newest; default 10 */
  limit?: number;
  /** Take interrupted audits in, marked `partial`. Default true. */
  partial?: boolean;
  /** Crawls and single-page audits together; otherwise only those of the kind asked for */
  allKinds?: boolean;
}

/**
 * One check over the audits of a {@link RuleHistory}: each list has an entry
 * per audit, in the same order. Null is "no reading", never zero.
 */
export interface RuleHistoryRow {
  ruleId: string;
  ruleName: string;
  /** As in {@link FolderRule} */
  issueName?: string;
  categoryId: string;
  advisory: boolean;
  /** Pages it failed on; null where it measured no page or did not run */
  fail: Array<number | null>;
  warn: Array<number | null>;
  /** Pages it took a reading on. 0: it ran and measured none. Null: that audit did not have it. */
  checked: Array<number | null>;
  /** `(fail + warn) / checked`, 0 to 1 */
  share: Array<number | null>;
}

// ─── Duplicates ─────────────────────────────────────────────────────────────

export type DuplicateKind = 'content' | 'near' | 'title' | 'description' | 'h1';

export const DUPLICATE_KINDS: ReadonlyArray<{ kind: DuplicateKind; label: string; ruleId: string }> = [
  { kind: 'content', label: 'Same content', ruleId: 'content-duplicate-exact' },
  { kind: 'near', label: 'Similar content', ruleId: 'content-duplicate-near' },
  { kind: 'title', label: 'Same title', ruleId: 'core-title-unique' },
  { kind: 'description', label: 'Same meta description', ruleId: 'content-duplicate-description' },
  { kind: 'h1', label: 'Same H1', ruleId: 'content-duplicate-h1' },
];

export const DUPLICATE_STATES = {
  open: 'Two or more of its pages can be indexed',
  canonicalised: 'Every page names the same canonical',
  'not-competing': 'At most one of its pages can be indexed',
  unknown: 'The audit did not store what would tell',
} as const;
export type DuplicateState = keyof typeof DUPLICATE_STATES;

export interface DuplicateQuery {
  kinds?: readonly DuplicateKind[];
  state?: DuplicateState;
  /** One group, by its id */
  group?: string;
  /** Groups this page is in */
  url?: string;
  /** Text in a URL or in the shared title, description or H1 */
  search?: string;
  /** Default 50, -1 for all */
  limit?: number;
  offset?: number;
  /** Members listed per group; default 10, -1 for all */
  members?: number;
  memberOffset?: number;
}

export interface DuplicateMember {
  url: string;
  statusCode: number | null;
  indexability: string | null;
  /** The canonical it names; null when it names none */
  canonical: string | null;
  /** Why it does not compete with the others; null when it does, or when that is not stored */
  outside: 'canonicalised' | 'noindex' | 'blocked' | 'paginated' | null;
  inlinks: number | null;
  /** URLs of the crawl that redirect here: the same page, not members of their own */
  redirectsHere: number;
  /** Similar content only: to the member closest to it, 0 to 1. Null when the audit did not store it. */
  similarity: number | null;
}

export interface DuplicateGroup {
  /** The same for the same group each time the audit is read */
  id: string;
  kind: DuplicateKind;
  /** The shared title, description or H1; null for content */
  value: string | null;
  size: number;
  /** Members that can be indexed and compete with each other; null when not stored */
  competing: number | null;
  state: DuplicateState;
  /** The one URL every member names as canonical, itself included; noindex and blocked members aside */
  canonicalTarget: string | null;
  /** Similar content only: every member has the very same text, so `content` has the group as well */
  identical: boolean;
  /** Competing pages first, then by links to them. A slice: `size` has them all. */
  members: DuplicateMember[];
}

export interface DuplicateKindSummary {
  kind: DuplicateKind;
  label: string;
  /** The check that reports it */
  ruleId: string;
  /** Null when the groups can be told; else why they cannot */
  unavailable: string | null;
  groups: number;
  /** Pages in them */
  pages: number;
  openGroups: number;
  openPages: number;
  /** Groups in each state; they add up to `groups` */
  states: Record<DuplicateState, number>;
  /**
   * URLs the check reported that are not a page of their own: they redirect to
   * one. The check's page count includes them; no group does. 0 for audits
   * whose checks compare such a URL's page once.
   */
  reportedRedirects: number;
  /** Pages the check reported only because such a URL leads to them. In no group either. */
  reportedAlone: number;
}
