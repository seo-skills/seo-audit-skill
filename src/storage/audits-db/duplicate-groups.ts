/**
 * Which pages of an audit are duplicates of each other, as groups.
 *
 * Nothing extra is stored for it. A group of the same content, title,
 * description or H1 is read off `audit_pages`; similar content is joined from
 * the closest pages its finding names on each page (up to twenty, both ways).
 * An audit from before schema 10 has no page facts, so there every kind is
 * joined from its findings, and which pages can be indexed is not known.
 *
 * A URL that redirects is the page it leads to, not a duplicate of it. The
 * checks of an audit stored by a development build of 9.0 or earlier counted
 * such a URL as a page, so their totals can be higher: see
 * `reportedRedirects` and `reportedAlone`, both 0 for a later audit.
 */
import type Database from 'better-sqlite3';
import { textKey } from '../../site/groups.js';
import { hashUrl } from '../utils/hash.js';
import { MEASURED } from './affected.js';
import { foldStored, foldText, hasPageRows } from './page-explorer.js';
import { PageQueryError } from './page-explorer-model.js';
import { pageKey } from './page-aliases.js';
import { hasRuleCounts } from './page-store.js';
import {
  DUPLICATE_KINDS,
  type DuplicateGroup,
  type DuplicateKind,
  type DuplicateKindSummary,
  type DuplicateMember,
  type DuplicateQuery,
  type DuplicateState,
} from './site-views-model.js';

/** One page, whatever URLs of the crawl lead to it */
interface Page {
  key: string;
  url: string;
  statusCode: number | null;
  indexability: string | null;
  canonical: string | null;
  inlinks: number | null;
  redirectsHere: number;
  /** The crawl fetched it under its own address, not only through a redirect */
  own: boolean;
  contentHash: string | null;
  title: string | null;
  description: string | null;
  h1: string | null;
  paginated: boolean;
}

interface Group {
  kind: DuplicateKind;
  /** What the id is made of */
  key: string;
  value: string | null;
  pages: Page[];
  similarity: Map<Page, number>;
}

const keyOf = pageKey;

export interface DuplicateAnswer {
  kinds: DuplicateKindSummary[];
  total: number;
  groups: DuplicateGroup[];
}

const noStates = (): Record<DuplicateState, number> => ({ open: 0, canonicalised: 0, 'not-competing': 0, unknown: 0 });

/** @throws {PageQueryError} */
export function duplicateGroups(db: Database.Database, auditId: number, query: DuplicateQuery = {}): DuplicateAnswer {
  const facts = hasPageRows(db, auditId);
  const pages = facts ? readPages(db, auditId) : new Map<string, Page>();
  const rules = readRules(db, auditId);
  const read = pageCount(db, auditId);

  const all: Group[] = [];
  const kinds = DUPLICATE_KINDS.map(({ kind, label, ruleId }): DuplicateKindSummary => {
    const summary = { kind, label, ruleId, unavailable: null, groups: 0, pages: 0, openGroups: 0, openPages: 0, states: noStates(), reportedRedirects: 0, reportedAlone: 0 };
    const rule = rules.get(ruleId);
    const fromFindings = kind === 'near' || !facts;
    const unavailable = read < 2
      ? read === 0
        ? 'No page was audited, so there is nothing to compare.'
        : 'This audit read one page; duplicates need a crawl.'
      : fromFindings && !rule
        ? `Not stored for this audit: it did not run ${ruleId}.`
        : fromFindings && rule!.measured === 0
          ? `Not stored for this audit: ${ruleId} compared no page.${rule!.why ? ` ${rule!.why}` : ''}`
          : kind === 'content' && ![...pages.values()].some(({ contentHash }) => contentHash !== null) && !fromFindings
            ? 'No page has enough text to compare: 50 characters or more.'
            : null;
    if (unavailable) return { ...summary, unavailable };

    const groups = fromFindings ? joined(db, auditId, kind, ruleId, pages) : sameValue(kind, pages);
    // The check found some, but an early version did not say which page is the other one
    if (groups === null) return { ...summary, unavailable: `Not stored for this audit: its ${ruleId} findings do not name the other pages.` };
    all.push(...groups);
    const open = groups.filter((group) => stateOf(group) === 'open');
    const states = noStates();
    for (const group of groups) states[stateOf(group)]++;
    const size = (of: Group[]) => of.reduce((sum, group) => sum + group.pages.length, 0);
    return {
      ...summary,
      groups: groups.length,
      pages: size(groups),
      openGroups: open.length,
      openPages: size(open),
      states,
      ...(facts && rule && reportedOutside(db, rule.id, groups, pages)),
    };
  });

  const search = query.search?.trim() ? foldText(query.search.trim()) : null;
  const page = query.url === undefined ? null : keyOf(query.url);
  // A URL that redirects is asked about as the page it leads to
  const asked = page !== null && facts ? landingOf(db, auditId, query.url!) ?? page : page;
  const states = new Map(all.map((group) => [group, stateOf(group)]));
  const matching = all.filter(
    (group) =>
      (!query.kinds?.length || query.kinds.includes(group.kind)) &&
      (!query.state || states.get(group) === query.state) &&
      (query.group === undefined || idOf(group) === query.group) &&
      (asked === null || group.pages.some(({ key }) => key === asked)) &&
      (search === null || foldText(group.value ?? '').includes(search) || group.pages.some(({ url }) => foldStored(url).includes(search)))
  );
  if (query.group !== undefined && matching.length === 0) {
    throw new PageQueryError(`This audit has no duplicate group "${query.group}".`, 'Take the id from the list of groups of the same audit.');
  }
  const rank: Record<DuplicateState, number> = { open: 0, unknown: 0, canonicalised: 1, 'not-competing': 2 };
  const order = new Map(DUPLICATE_KINDS.map(({ kind }, index) => [kind, index]));
  matching.sort(
    (a, b) =>
      rank[states.get(a)!] - rank[states.get(b)!] || b.pages.length - a.pages.length || order.get(a.kind)! - order.get(b.kind)! || (a.pages[0]!.url < b.pages[0]!.url ? -1 : 1)
  );
  const { limit = 50, offset = 0, members = 10, memberOffset = 0 } = query;
  return {
    kinds,
    total: matching.length,
    groups: matching.slice(offset, limit < 0 ? undefined : offset + limit).map((group) => describe(group, states.get(group)!, memberOffset, members)),
  };
}

/**
 * The pages the groups are made of, and how many have nothing to compare: no
 * title, or too little text for a content hash. Null for an audit without a
 * list of its pages. Similar content does not say which pages it left out.
 */
export function duplicateUniverse(db: Database.Database, auditId: number): { pages: number; without: Record<DuplicateKind, number> } | null {
  if (!hasPageRows(db, auditId)) return null;
  const pages = [...readPages(db, auditId).values()];
  const without = (kind: keyof typeof KEY) => pages.filter((page) => KEY[kind](page) === undefined).length;
  return { pages: pages.length, without: { content: without('content'), near: 0, title: without('title'), description: without('description'), h1: without('h1') } };
}

// ─── Pages ──────────────────────────────────────────────────────────────────

function readPages(db: Database.Database, auditId: number): Map<string, Page> {
  const paginated = laterPages(db, auditId);
  type Row = Omit<Page, 'key' | 'paginated' | 'redirectsHere' | 'own'> & { id: number; state: string; finalUrl: string | null; redirects: number };
  const rows = db
    .prepare(
      `SELECT id, state, url, final_url AS finalUrl, redirects, status_code AS statusCode, indexability, canonical, inlinks,
         content_hash AS contentHash, title, description, h1
       FROM audit_pages WHERE audit_id = ? AND state IN ('audited', 'redirect') AND status_code BETWEEN 200 AND 299 ORDER BY state = 'redirect', position`
    )
    .all(auditId) as Row[];
  const pages = new Map<string, Page>();
  for (const { id, state, finalUrl, redirects, ...row } of rows) {
    const url = redirects > 0 ? (finalUrl ?? row.url) : row.url;
    const key = keyOf(url);
    const known = pages.get(key);
    // Read last, and has nothing of the page's: it only counts as a way there
    if (state === 'redirect') {
      if (known) known.redirectsHere++;
      continue;
    }
    const page: Page = { ...row, key, url, paginated: paginated.has(id), own: redirects === 0, redirectsHere: (known?.redirectsHere ?? 0) + (redirects > 0 ? 1 : 0) };
    // The URL's own row describes it better than one that led to it: its links are its own
    if (!known || (page.own && !known.own)) pages.set(key, page);
    else known.redirectsHere = page.redirectsHere;
  }
  return pages;
}

/** Later pages of a series, which repeat the first one's title by design. Only the checks that leave them out say so. */
function laterPages(db: Database.Database, auditId: number): Set<number> {
  const refs = DUPLICATE_KINDS.map(({ ruleId }) => ruleId);
  const ids = db
    .prepare(
      `SELECT f.page_id FROM audit_findings f
       WHERE f.rule_ref = (SELECT id FROM audit_rules WHERE audit_id = ? AND rule_id IN (${refs.map(() => '?').join(', ')}) ORDER BY position LIMIT 1)
         AND f.status = 'not-measured' AND f.message LIKE '%paginated series%'`
    )
    .pluck()
    .all(auditId, ...refs) as number[];
  return new Set(ids);
}

function landingOf(db: Database.Database, auditId: number, url: string): string | null {
  const row = db.prepare('SELECT final_url FROM audit_pages WHERE audit_id = ? AND url = ? AND redirects > 0').pluck().get(auditId, url) as string | null | undefined;
  return row ? keyOf(row) : null;
}

/** A crawl writes its page count at its end; until then it is the pages it has stored */
function pageCount(db: Database.Database, auditId: number): number {
  return db
    .prepare("SELECT CASE status WHEN 'running' THEN (SELECT COUNT(*) FROM audit_pages p WHERE p.audit_id = a.id) ELSE pages_audited END FROM audits a WHERE id = ?")
    .pluck().get(auditId) as number;
}

/**
 * What a check reported and no group has: URLs that redirect, and pages whose
 * only double is such a URL. The one URL that stands in for a page the crawl
 * did not fetch under its own address is that page, not a URL beside it.
 */
function reportedOutside(db: Database.Database, rule: number, groups: readonly Group[], known: ReadonlyMap<string, Page>): Pick<DuplicateKindSummary, 'reportedRedirects' | 'reportedAlone'> {
  const reported = db
    .prepare("SELECT DISTINCT p.url, CASE WHEN p.redirects > 0 THEN p.final_url END FROM audit_findings f JOIN audit_pages p ON p.id = f.page_id WHERE f.rule_ref = ? AND f.status IN ('fail', 'warn')")
    .raw()
    .all(rule) as Array<[url: string, finalUrl: string | null]>;
  const members = new Set(groups.flatMap(({ pages }) => pages.map(({ key }) => key)));
  const own = new Set(reported.filter(([, finalUrl]) => finalUrl === null).map(([url]) => keyOf(url)));
  for (const [, finalUrl] of reported) if (finalUrl !== null && !known.get(keyOf(finalUrl))?.own) own.add(keyOf(finalUrl));
  return { reportedRedirects: reported.length - own.size, reportedAlone: [...own].filter((key) => !members.has(key)).length };
}

// ─── The checks and their findings ──────────────────────────────────────────

interface StoredRule {
  id: number;
  measured: number;
  /** What it said where it took no reading */
  why: string | null;
}

function readRules(db: Database.Database, auditId: number): Map<string, StoredRule> {
  const ids = JSON.stringify(DUPLICATE_KINDS.map(({ ruleId }) => ruleId));
  const rows = (
    hasRuleCounts(db, auditId)
      ? db.prepare(
          `SELECT rule_id AS ruleId, id, pass_pages + warn_pages + fail_pages AS measured,
             (SELECT message FROM audit_findings f WHERE f.rule_ref = r.id AND f.status = 'not-measured' LIMIT 1) AS why
           FROM audit_rules r WHERE audit_id = ? AND rule_id IN (SELECT value FROM json_each(?))`
        )
      : db.prepare(
          `SELECT rule_id AS ruleId, 0 AS id, SUM(${MEASURED}) AS measured, MAX(CASE WHEN NOT ${MEASURED} THEN message END) AS why
           FROM audit_results WHERE audit_id = ? AND rule_id IN (SELECT value FROM json_each(?)) GROUP BY rule_id`
        )
  ).all(auditId, ids) as Array<StoredRule & { ruleId: string }>;
  return new Map(rows.map(({ ruleId, ...rule }) => [ruleId, rule]));
}

interface Finding {
  url: string;
  finalUrl: string | null;
  details: Record<string, unknown>;
}

function findingsOf(db: Database.Database, auditId: number, ruleId: string): Finding[] {
  const rows = (
    hasRuleCounts(db, auditId)
      ? db.prepare(
          `SELECT p.url, CASE WHEN p.redirects > 0 THEN p.final_url END AS finalUrl, f.details_json AS json
           FROM audit_rules r JOIN audit_findings f ON f.rule_ref = r.id AND f.status IN ('fail', 'warn') JOIN audit_pages p ON p.id = f.page_id
           WHERE r.audit_id = ? AND r.rule_id = ? ORDER BY f.position`
        )
      : db.prepare(
          `SELECT page_url AS url, NULL AS finalUrl, details_json AS json FROM audit_results
           WHERE audit_id = ? AND rule_id = ? AND status IN ('fail', 'warn') AND ${MEASURED} ORDER BY id`
        )
  ).all(auditId, ruleId) as Array<{ url: string; finalUrl: string | null; json: string | null }>;
  return rows.map(({ url, finalUrl, json }) => ({ url, finalUrl, details: json ? (JSON.parse(json) as Record<string, unknown>) : {} }));
}

// ─── Groups ─────────────────────────────────────────────────────────────────

/** What two pages of a kind have in common: the same comparison as the check makes */
const KEY: Record<Exclude<DuplicateKind, 'near'>, (page: Page) => string | undefined> = {
  content: (page) => page.contentHash ?? undefined,
  title: (page) => textKey(page.title ?? undefined),
  description: (page) => textKey(page.description ?? undefined),
  h1: (page) => page.h1?.trim() || undefined,
};
const TEXT = { title: 'title', description: 'description', h1: 'h1' } as const;
const hasText = (kind: DuplicateKind): kind is keyof typeof TEXT => kind in TEXT;

function sameValue(kind: Exclude<DuplicateKind, 'near'>, pages: ReadonlyMap<string, Page>): Group[] {
  const byKey = new Map<string, Page[]>();
  for (const page of pages.values()) {
    const key = KEY[kind](page);
    if (key === undefined) continue;
    const group = byKey.get(key);
    if (group) group.push(page);
    else byKey.set(key, [page]);
  }
  return [...byKey]
    .filter(([, members]) => members.length > 1)
    .map(([key, members]) => ({ kind, key, value: hasText(kind) ? members[0]![TEXT[kind]]!.trim() : null, pages: members, similarity: new Map() }));
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : typeof value === 'string' ? [value] : []);

/**
 * Pages joined by what a check's findings say about each: "this one has the
 * same as those". Null when they do not name those.
 */
function joined(db: Database.Database, auditId: number, kind: DuplicateKind, ruleId: string, known: ReadonlyMap<string, Page>): Group[] | null {
  const findings = findingsOf(db, auditId, ruleId);
  const pages = new Map(known);
  const landing = new Map(findings.flatMap(({ url, finalUrl }) => (finalUrl ? [[keyOf(url), keyOf(finalUrl)] as const] : [])));
  const pageOf = (url: string): Page => {
    const asked = keyOf(url);
    const key = landing.get(asked) ?? asked;
    let page = pages.get(key);
    if (!page) {
      page = {
        key, url, statusCode: null, indexability: null, canonical: null, inlinks: null, redirectsHere: 0, own: true,
        contentHash: null, title: null, description: null, h1: null, paginated: false,
      };
      pages.set(key, page);
    }
    return page;
  };

  const above = new Map<Page, Page>();
  const rootOf = (page: Page): Page => {
    let root = page;
    for (let up = above.get(root); up; up = above.get(root)) root = up;
    for (let at = page; at !== root; ) {
      const next = above.get(at)!;
      above.set(at, root);
      at = next;
    }
    return root;
  };
  const members = new Set<Page>();
  const similarity = new Map<Page, number>();
  const closest = (page: Page, value: number) => similarity.set(page, Math.max(value, similarity.get(page) ?? 0));
  const byText = new Map<string, Page>();
  const texts = new Map<Page, string>();
  const join = (a: Page, b: Page) => {
    members.add(a).add(b);
    const [x, y] = [rootOf(a), rootOf(b)];
    if (x !== y) above.set(y, x);
  };

  for (const { url, details } of findings) {
    const page = pageOf(url);
    const text = hasText(kind) ? strings(details[kind])[0] : undefined;
    const key = kind === 'h1' ? text?.trim() : textKey(text);
    if (key) {
      const first = byText.get(key);
      if (first && first !== page) join(first, page);
      else byText.set(key, page);
      texts.set(page, text!.trim());
    }
    const others = kind === 'near' ? strings(details.similarUrls ?? details.mostSimilarUrl) : strings(details.duplicateUrls ?? details.duplicateOf);
    const values = Array.isArray(details.similarities) ? (details.similarities as unknown[]) : [];
    others.forEach((other, index) => {
      const its = pageOf(other);
      // The page and a URL that redirects to it
      if (its === page) return;
      join(page, its);
      const value = values[index] ?? (other === details.mostSimilarUrl ? details.highestSimilarity : undefined);
      if (kind === 'near' && typeof value === 'number') {
        closest(page, value);
        closest(its, value);
      }
    });
  }
  if (findings.length > 0 && members.size === 0) {
    // Every one of them may be a URL and its redirect, which the findings do name
    return findings.some(({ details }) => strings(details.similarUrls ?? details.duplicateUrls ?? details.duplicateOf ?? details.mostSimilarUrl).length > 0) ? [] : null;
  }

  const groups = new Map<Page, Page[]>();
  for (const page of members) {
    const root = rootOf(page);
    const group = groups.get(root);
    if (group) group.push(page);
    else groups.set(root, [page]);
  }
  return [...groups.values()].map((group) => {
    const value = group.map((page) => texts.get(page)).find((text) => text !== undefined) ?? null;
    return { kind, key: (hasText(kind) && value !== null && textKey(value)) || group.map(({ key }) => key).sort()[0]!, value, pages: group, similarity };
  });
}

// ─── What a group says ──────────────────────────────────────────────────────

/** Names another page as canonical. An interrupted crawl did not yet look past a slash at the end. */
const namesAnother = (page: Page): boolean => page.indexability === 'canonicalised' && page.canonical !== null && keyOf(page.canonical) !== page.key;

function outsideOf(page: Page): DuplicateMember['outside'] {
  if (page.indexability === 'noindex' || page.indexability === 'blocked') return page.indexability;
  if (namesAnother(page)) return 'canonicalised';
  return page.paginated ? 'paginated' : null;
}

function competingOf(group: Group): number | null {
  return group.pages.some(({ indexability }) => indexability === null) ? null : group.pages.filter((page) => outsideOf(page) === null).length;
}

/** The one URL that every member able to name a canonical names, or is */
function canonicalTarget(group: Group): string | null {
  const targets = new Map<string, string>();
  for (const page of group.pages) {
    if (page.indexability === null) return null;
    if (page.indexability === 'noindex' || page.indexability === 'blocked') continue;
    const target = namesAnother(page) ? page.canonical! : page.url;
    targets.set(keyOf(target), target);
  }
  return targets.size === 1 ? [...targets.values()][0]! : null;
}

function stateOf(group: Group): DuplicateState {
  const competing = competingOf(group);
  if (competing === null) return 'unknown';
  if (competing > 1) return 'open';
  return canonicalTarget(group) !== null && group.pages.some(namesAnother) ? 'canonicalised' : 'not-competing';
}

const idOf = (group: Group): string => `${group.kind}-${hashUrl(group.key)}`;

function describe(group: Group, state: DuplicateState, offset: number, limit: number): DuplicateGroup {
  const { kind, value, similarity } = group;
  const first = group.pages[0]!;
  const members = [...group.pages].sort(
    (a, b) => Number(outsideOf(a) !== null) - Number(outsideOf(b) !== null) || (b.inlinks ?? -1) - (a.inlinks ?? -1) || (a.url < b.url ? -1 : 1)
  );
  return {
    id: idOf(group),
    kind,
    value,
    size: group.pages.length,
    competing: competingOf(group),
    state,
    canonicalTarget: canonicalTarget(group),
    identical: kind === 'content' || (first.contentHash !== null && group.pages.every(({ contentHash }) => contentHash === first.contentHash)),
    members: members.slice(offset, limit < 0 ? undefined : offset + limit).map((page) => ({
      url: page.url,
      statusCode: page.statusCode,
      indexability: page.indexability,
      canonical: page.canonical,
      outside: outsideOf(page),
      inlinks: page.inlinks,
      redirectsHere: page.redirectsHere,
      similarity: kind === 'near' ? (similarity.get(page) ?? null) : null,
    })),
  };
}
