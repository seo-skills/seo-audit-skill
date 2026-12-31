/**
 * Which addresses an issue names in two crawls, for the checks whose finding is
 * a list of broken addresses. A page with one broken link swapped for another
 * fails the same check with the same words, so `crawl-diff.ts` alone calls it
 * "still there".
 *
 * Only for the checks in {@link ADDRESS_RULES}, and by the addresses alone:
 * messages hold counts and times that move on every run.
 *
 * What cannot be told is said, never guessed:
 * - links are read from the link tables, which have all of them; a finding
 *   keeps ten. Without the tables in both audits nothing is said;
 * - images and fragments have no table, so a finding that kept fewer than it
 *   counted cannot be compared;
 * - an address the other crawl met on the page and could not check is neither
 *   new nor gone.
 */
import type Database from 'better-sqlite3';
import type { AddressChange } from './crawl-diff-model.js';
import { hashUrl } from '../utils/hash.js';
import { LINK_TYPES } from './links-model.js';

/** Where the addresses of each check are kept */
const ADDRESS_RULES = {
  'links-broken-internal': { internal: 1 },
  'links-external-valid': { internal: 0 },
  'images-broken': { list: 'brokenImages', value: 'src', prefix: '', unsure: ['notCheckedCount', 'unverifiedCount', 'unansweredCount', 'loadedNotCheckedCount', 'narrowerNotCheckedCount'] },
  'links-broken-fragment': { list: 'brokenFragments', value: null, prefix: '#', unsure: ['leftToScript'] },
} as const satisfies Record<string, LinkRule | ListRule>;

interface LinkRule {
  /** `audit_link_targets.internal` of its links */
  internal: 0 | 1;
}

interface ListRule {
  /** The list in the finding's details, `brokenCount` long unless it was cut */
  list: string;
  /** The field of an entry that holds the address; null when the entry is it */
  value: string | null;
  /** Put before it to read as an address */
  prefix: string;
  /** Counts of what the check met and could not settle */
  unsure: readonly string[];
}

export const namesAddresses = (ruleId: string): boolean => Object.hasOwn(ADDRESS_RULES, ruleId);

interface Side {
  /** `audits.id` */
  id: number;
  counted: boolean;
}

/** One page that has the issue in both crawls */
interface StayedPage {
  pid: number;
  url: string;
  now_id: number | null;
  was_id: number | null;
  /** Read at its own address in both crawls */
  own: number;
}

/** By rule id, the pages whose addresses differ or cannot be compared; every other page has the same ones */
export type AddressChanges = ReadonlyMap<string, ReadonlyMap<number, AddressChange>>;

const NOT_OWN = 'the address was not a page of its own in both crawls';
const DISAGREE = 'the stored links do not match what the check counted';
/** `links-redirect-chains` reports these, not the check for broken links */
const LOOP = 'redirects in a loop';

/** @param t - Prefix of the pair's temporary tables, with its pages, rules and issues filled in */
export function addressChanges(db: Database.Database, t: string, now: Side, was: Side): AddressChanges {
  const changes = new Map<string, Map<number, AddressChange>>();
  const stayed = db.prepare(
    `SELECT p.pid, p.url, p.now_id, p.was_id, p.now_self AND p.was_self AS own
     FROM ${t}_issues i JOIN ${t}_rules r ON r.n = i.n JOIN ${t}_pages p ON p.pid = i.pid
     WHERE r.rule_id = ? AND i.now > 0 AND i.was > 0 ORDER BY p.pid`
  );
  for (const [ruleId, rule] of Object.entries(ADDRESS_RULES)) {
    const all = stayed.all(ruleId) as StayedPage[];
    if (all.length === 0) continue;
    const found = new Map<number, AddressChange>();
    for (const page of all) if (!page.own) found.set(page.pid, unknown(NOT_OWN));
    const pages = all.filter((page) => page.own);
    if ('internal' in rule) compareLinks(db, `${t}_named`, ruleId, rule, pages, now, was, found);
    else compareLists(db, ruleId, rule, pages, now, was, found);
    changes.set(ruleId, found);
  }
  return changes;
}

const unknown = (why: string): AddressChange => ({ added: [], gone: [], unknown: why });

/** What the check stored on a page it did not pass */
function detailsReader(db: Database.Database, ruleId: string, { id, counted }: Side): (page: StayedPage, pageId: number | null) => Record<string, unknown> | null {
  const read = counted
    ? db.prepare("SELECT details_json FROM audit_findings WHERE page_id = ? AND rule_ref = (SELECT id FROM audit_rules WHERE audit_id = ? AND rule_id = ?) AND status IN ('fail', 'warn') LIMIT 1").pluck()
    : db.prepare("SELECT details_json FROM audit_results WHERE audit_id = ? AND rule_id = ? AND page_url_hash = ? AND page_url = ? AND status IN ('fail', 'warn') LIMIT 1").pluck();
  return (page, pageId) => {
    const json = (counted ? read.get(pageId, id, ruleId) : read.get(id, ruleId, hashUrl(page.url), page.url)) as string | null | undefined;
    const details: unknown = json ? JSON.parse(json) : null;
    return typeof details === 'object' && details !== null ? (details as Record<string, unknown>) : null;
  };
}

function compareLinks(db: Database.Database, named: string, ruleId: string, { internal }: LinkRule, pages: readonly StayedPage[], now: Side, was: Side, found: Map<number, AddressChange>): void {
  const complete = db.prepare("SELECT links_state = 'complete' FROM audits WHERE id = ?").pluck();
  const [nowHas, wasHas] = [now, was].map(({ id, counted }) => counted && complete.get(id) === 1);
  if (!nowHas || !wasHas) {
    const why = !nowHas && !wasHas ? 'neither audit stored every link' : `the ${nowHas ? 'earlier' : 'later'} audit did not store every link`;
    for (const { pid } of pages) found.set(pid, unknown(why));
    return;
  }

  // The broken links of each page, from the broken URLs: they are few, and the edges are many
  db.prepare(`CREATE TEMP TABLE ${named} (side TEXT NOT NULL, pid INTEGER NOT NULL, url TEXT NOT NULL, PRIMARY KEY (side, pid, url)) WITHOUT ROWID`).run();
  db.prepare(`CREATE TEMP TABLE ${named}_pages (page_id INTEGER PRIMARY KEY, pid INTEGER NOT NULL)`).run();
  const list = db.prepare(`INSERT OR IGNORE INTO ${named}_pages VALUES (?, ?)`);
  const inText = `l.type IN (${LINK_TYPES.indexOf('link')}, ${LINK_TYPES.indexOf('image')})`;
  for (const [side, audit] of [['now', now], ['was', was]] as const) {
    for (const page of pages) list.run(page[`${side}_id`], page.pid);
    db.prepare(
      `INSERT OR IGNORE INTO ${named}
       SELECT '${side}', s.pid, t.url
       FROM audit_link_targets t CROSS JOIN audit_links l ON l.target_id = t.id CROSS JOIN audit_link_edges e ON e.link_id = l.id
       CROSS JOIN ${named}_pages s ON s.page_id = e.page_id
       WHERE t.audit_id = ? AND t.verdict = 'broken' AND t.internal = ? AND t.reason IS NOT '${LOOP}' AND ${inText}`
    ).run(audit.id, internal);
    db.prepare(`DELETE FROM ${named}_pages`).run();
  }

  const counts = db.prepare(`SELECT COUNT(*) FROM ${named} WHERE side = ? AND pid = ?`).pluck();
  const [nowDetails, wasDetails] = [detailsReader(db, ruleId, now), detailsReader(db, ruleId, was)];
  const agree = new Set<number>();
  for (const page of pages) {
    const same = nowDetails(page, page.now_id)?.['brokenCount'] === counts.get('now', page.pid) && wasDetails(page, page.was_id)?.['brokenCount'] === counts.get('was', page.pid);
    if (same) agree.add(page.pid);
    else found.set(page.pid, unknown(DISAGREE));
  }

  const only = db.prepare(
    `SELECT a.pid, a.url FROM ${named} a WHERE a.side = ?
     AND NOT EXISTS (SELECT 1 FROM ${named} b WHERE b.side = ? AND b.pid = a.pid AND b.url = a.url) ORDER BY a.pid, a.url`
  );
  const target = db.prepare('SELECT id, verdict FROM audit_link_targets WHERE audit_id = ? AND url = ?');
  const onPage = db.prepare(`SELECT 1 FROM audit_link_edges e JOIN audit_links l ON l.id = e.link_id WHERE e.page_id = ? AND l.target_id = ? AND ${inText} LIMIT 1`).pluck();
  const ids = new Map(pages.map((page) => [page.pid, page]));
  const unsettled = new Map<number, number>();
  for (const [side, other, audit] of [['now', 'was', was], ['was', 'now', now]] as const) {
    for (const { pid, url } of only.all(side, other) as Array<{ pid: number; url: string }>) {
      if (!agree.has(pid)) continue;
      const known = target.get(audit.id, url) as { id: number; verdict: string | null } | undefined;
      // Linked there too, and refused, not asked or in a loop then: it may have been broken all along
      if (known && known.verdict !== 'ok' && onPage.get(ids.get(pid)![`${other}_id`], known.id)) {
        unsettled.set(pid, (unsettled.get(pid) ?? 0) + 1);
        continue;
      }
      const change = found.get(pid) ?? { added: [], gone: [] };
      change[side === 'now' ? 'added' : 'gone'].push(url);
      found.set(pid, change);
    }
  }
  for (const [pid, n] of unsettled) {
    found.set(pid, { ...(found.get(pid) ?? { added: [], gone: [] }), unknown: `one of the crawls could not check ${n} of the addresses` });
  }
  db.prepare(`DROP TABLE ${named}`).run();
  db.prepare(`DROP TABLE ${named}_pages`).run();
}

function compareLists(db: Database.Database, ruleId: string, rule: ListRule, pages: readonly StayedPage[], now: Side, was: Side, found: Map<number, AddressChange>): void {
  const [nowDetails, wasDetails] = [detailsReader(db, ruleId, now), detailsReader(db, ruleId, was)];
  for (const page of pages) {
    const after = listOf(rule, nowDetails(page, page.now_id));
    const before = listOf(rule, wasDetails(page, page.was_id));
    if (!after || !before) {
      found.set(page.pid, unknown(!after && !before ? 'neither audit kept all of the addresses' : `the ${after ? 'earlier' : 'later'} audit did not keep all of the addresses`));
      continue;
    }
    const added = [...after.values].filter((value) => !before.values.has(value));
    const gone = [...before.values].filter((value) => !after.values.has(value));
    if (added.length + gone.length === 0) continue;
    // Which ones the check could not settle was not kept, only how many
    const doubt = (added.length > 0 && before.unsure) || (gone.length > 0 && after.unsure);
    found.set(page.pid, {
      added: before.unsure ? [] : added,
      gone: after.unsure ? [] : gone,
      ...(doubt && { unknown: 'one of the crawls could not check every address on the page' }),
    });
  }
}

/** The addresses a finding holds; null when it does not hold all that it counted */
function listOf(rule: ListRule, details: Record<string, unknown> | null): { values: Set<string>; unsure: boolean } | null {
  const list = details?.[rule.list];
  if (!details || !Array.isArray(list) || list.length !== details['brokenCount']) return null;
  const values = list.map((entry: unknown) => (rule.value === null ? entry : (entry as Record<string, unknown> | null)?.[rule.value]));
  if (!values.every((value): value is string => typeof value === 'string')) return null;
  return { values: new Set(values.map((value) => rule.prefix + value)), unsure: rule.unsure.some((name) => Number(details[name] ?? 0) > 0) };
}
