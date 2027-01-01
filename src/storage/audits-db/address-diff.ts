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
 * - images and fragments have no table. A finding that lists fewer than it
 *   counted has them all in `addresses_json`; stored before that column, it
 *   still settles some of it: see `compareLists`;
 * - an address the other crawl met on the page and could not check is neither
 *   new nor gone.
 */
import type Database from 'better-sqlite3';
import type { AddressChange } from './crawl-diff-model.js';
import { onSite } from './one-page.js';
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
  /** Its address of the pair's only page, when the other audit wrote it differently */
  storedAs?: string | undefined;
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

/** One page that has the issue now and did not have it before, or had no answer */
type FreshPage = Pick<StayedPage, 'pid' | 'now_id' | 'was_id' | 'own'> & { change: 'appeared' | 'measured-now' };

/** By rule id, pages (`pid`) */
type PagesOfRules = ReadonlyMap<string, ReadonlySet<number>>;

export interface BrokenBefore {
  /**
   * Pages where a check passed and now names broken addresses, none of which is
   * known to be new: the earlier crawl met each on the page and got no verdict (a
   * check passes with links that refused it), or did not store which it met.
   */
  unchecked: PagesOfRules;
  /**
   * Pages where a check had no answer, and now names a broken address that is
   * known to be new: it was not on the page, or it worked. One link that refused
   * the earlier crawl says nothing of the others.
   */
  knownNew: PagesOfRules;
}

/** What the earlier crawl knew of the broken addresses a check names now, on pages where it named none */
export function brokenBefore(db: Database.Database, t: string, now: Side, was: Side): BrokenBefore {
  const pages = db.prepare(
    `SELECT p.pid, p.now_id, p.was_id, p.now_self AND p.was_self AS own, i.change FROM ${t}_issues i JOIN ${t}_rules r ON r.n = i.n JOIN ${t}_pages p ON p.pid = i.pid
     WHERE r.rule_id = ? AND i.change IN ('appeared', 'measured-now') ORDER BY p.pid`
  );
  const has = statesOf(db, was);
  const [unchecked, knownNew] = [new Map<string, Set<number>>(), new Map<string, Set<number>>()];
  /** @param isNew - Whether one of the addresses is known to be new; null when the page names none that can be read */
  const collect = (ruleId: string, isNew: (page: FreshPage) => boolean | null, whenUnnamed: boolean) => {
    for (const page of pages.all(ruleId) as FreshPage[]) {
      const known = isNew(page);
      const into = page.change === 'appeared' ? (known === false || (known === null && whenUnnamed)) && unchecked : page.own && known === true && knownNew;
      if (into) into.set(ruleId, (into.get(ruleId) ?? new Set()).add(page.pid));
    }
  };

  const brokenLinks = db.prepare(`SELECT DISTINCT t.url ${LINKS_OF} AND t.verdict = 'broken' AND t.internal = ? AND t.reason IS NOT '${LOOP}'`).pluck();
  const linkBefore = db.prepare(`SELECT t.verdict ${LINKS_OF} AND t.url = ? LIMIT 1`).pluck();
  for (const [ruleId, rule] of Object.entries(ADDRESS_RULES)) {
    if (!('internal' in rule)) continue;
    // Without the links: internal ones all had a verdict where the check passed, external ones need not have
    collect(ruleId, (page) => {
      const broken = has.links ? (brokenLinks.all(page.now_id, rule.internal) as string[]) : [];
      return broken.length === 0 ? null : broken.some((url) => !isOpen(linkBefore.get(page.was_id, url)));
    }, !has.links && rule.internal === 0);
  }

  const image = ADDRESS_RULES['images-broken'];
  const details = detailsReader(db, 'images-broken', now);
  const fileBefore = db.prepare('SELECT f.verdict FROM audit_file_uses u JOIN audit_files f ON f.id = u.file_id WHERE u.page_id = ? AND f.url = ? LIMIT 1').pluck();
  collect('images-broken', (page) => {
    const broken = has.files ? listOf(image, details({ ...page, url: '' }, page.now_id), (value) => value) : null;
    return broken && [...broken.values.keys()].some((url) => !isOpen(fileBefore.get(page.was_id, url)));
  }, true);
  return { unchecked, knownNew };
}

/**
 * Pages of both crawls where the later one got no verdict on an address that is
 * new on the page or worked before: broken or not, the check does not say.
 */
export function openNow(db: Database.Database, t: string, now: Side, was: Side): Map<string, Set<number>> {
  const found = new Map<string, Set<number>>();
  const [nowHas, wasHas] = [statesOf(db, now), statesOf(db, was)];
  const add = (ruleId: string, pids: unknown[]) => void (pids.length > 0 && found.set(ruleId, new Set(pids as number[])));
  const own = 'p.now_self AND p.was_self AND p.now_id IS NOT NULL AND p.was_id IS NOT NULL';
  if (nowHas.links && wasHas.links) {
    const links = db.prepare(
      `SELECT DISTINCT p.pid FROM ${t}_pages p CROSS JOIN audit_link_edges e ON e.page_id = p.now_id CROSS JOIN audit_links l ON l.id = e.link_id CROSS JOIN audit_link_targets t ON t.id = l.target_id
       WHERE ${own} AND ${IN_TEXT} AND t.internal = ? AND t.verdict IN ('unverified', 'not-checked')
         AND COALESCE((SELECT o.verdict FROM audit_link_targets o WHERE o.audit_id = ? AND o.url = t.url
           AND EXISTS (SELECT 1 FROM audit_link_edges oe JOIN audit_links ol ON ol.id = oe.link_id WHERE oe.page_id = p.was_id AND ol.target_id = o.id)), 'ok') = 'ok'`
    ).pluck();
    for (const [ruleId, rule] of Object.entries(ADDRESS_RULES)) if ('internal' in rule) add(ruleId, links.all(rule.internal, was.id));
  }
  if (nowHas.files && wasHas.files) {
    const images = db.prepare(
      `SELECT DISTINCT p.pid FROM ${t}_pages p CROSS JOIN audit_file_uses u ON u.page_id = p.now_id CROSS JOIN audit_files f ON f.id = u.file_id
       WHERE ${own} AND f.kind = 'image' AND f.verdict IN ('unverified', 'not-checked')
         AND COALESCE((SELECT o.verdict FROM audit_files o JOIN audit_file_uses ou ON ou.file_id = o.id AND ou.page_id = p.was_id WHERE o.audit_id = ? AND o.url = f.url), 'ok') = 'ok'`
    ).pluck();
    add('images-broken', images.all(was.id));
  }
  return found;
}

const IN_TEXT = `l.type IN (${LINK_TYPES.indexOf('link')}, ${LINK_TYPES.indexOf('image')})`;
const LINKS_OF = `FROM audit_link_edges e JOIN audit_links l ON l.id = e.link_id JOIN audit_link_targets t ON t.id = l.target_id WHERE e.page_id = ? AND ${IN_TEXT}`;

/** Whether an audit kept every link and every file */
function statesOf(db: Database.Database, { id }: Side): { links: boolean; files: boolean } {
  const row = db.prepare('SELECT links_state AS links, files_state AS files FROM audits WHERE id = ?').get(id) as { links: string | null; files: string | null } | undefined;
  return { links: row?.links === 'complete', files: row?.files === 'complete' };
}

/** Whether a page has at most so many internal links in both crawls, itself not counted; false when either did not store them */
export function linksAtMost(db: Database.Database, t: string, now: Side, was: Side): (pid: number, most: number) => boolean {
  if (![now, was].every((side) => statesOf(db, side).links)) return () => false;
  const page = db.prepare(`SELECT now_id, was_id FROM ${t}_pages WHERE pid = ?`);
  const urls = db.prepare(`SELECT DISTINCT t.url ${LINKS_OF} AND t.internal = 1`).pluck();
  const ofPage = db.prepare('SELECT COALESCE(final_url, url) FROM audit_pages WHERE id = ?').pluck();
  const plain = (url: string) => url.split('#')[0]!;
  return (pid, most) => {
    const { now_id, was_id } = page.get(pid) as { now_id: number | null; was_id: number | null };
    return [now_id, was_id].every((id) => {
      if (id === null) return false;
      const targets = new Set((urls.all(id) as string[]).map(plain));
      targets.delete(plain(ofPage.get(id) as string));
      return targets.size <= most;
    });
  };
}

/** Met and not settled; `undefined` is an address the page did not have */
const isOpen = (verdict: unknown): boolean => verdict !== undefined && verdict !== 'ok';

const unknown = (why: string): AddressChange => ({ added: [], gone: [], unknown: why });

/** What the check stored on a page it did not pass */
function detailsReader(db: Database.Database, ruleId: string, { id, counted, storedAs }: Side): (page: StayedPage, pageId: number | null) => Stored | null {
  const read = counted
    ? db.prepare("SELECT details_json AS details, addresses_json AS addresses FROM audit_findings WHERE page_id = ? AND rule_ref = (SELECT id FROM audit_rules WHERE audit_id = ? AND rule_id = ?) AND status IN ('fail', 'warn') LIMIT 1")
    : db.prepare("SELECT details_json AS details, NULL AS addresses FROM audit_results WHERE audit_id = ? AND rule_id = ? AND page_url_hash = ? AND page_url = ? AND status IN ('fail', 'warn') LIMIT 1");
  return (page, pageId) => {
    const url = storedAs ?? page.url;
    const row = (counted ? read.get(pageId, id, ruleId) : read.get(id, ruleId, hashUrl(url), url)) as { details: string | null; addresses: string | null } | undefined;
    const details: unknown = row?.details ? JSON.parse(row.details) : null;
    if (typeof details !== 'object' || details === null) return null;
    return { details: details as Record<string, unknown>, all: row!.addresses ? (JSON.parse(row!.addresses) as string[]) : null };
  };
}

interface Stored {
  details: Record<string, unknown>;
  /** Every address, where the details list fewer than they count */
  all: string[] | null;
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
    const same = nowDetails(page, page.now_id)?.details['brokenCount'] === counts.get('now', page.pid) && wasDetails(page, page.was_id)?.details['brokenCount'] === counts.get('was', page.pid);
    if (same) agree.add(page.pid);
    else found.set(page.pid, unknown(DISAGREE));
  }

  // The links of a page asked for with `www.` or over http say so too, and are the same links
  const respelled = was.storedAs !== undefined;
  if (respelled) db.function('on_site', { deterministic: true }, onSite(was.storedAs!) as (url: unknown) => string);
  const same = (a: string, b: string) => (respelled ? `on_site(${a}) = on_site(${b})` : `${a} = ${b}`);
  const only = db.prepare(
    `SELECT a.pid, a.url FROM ${named} a WHERE a.side = ?
     AND NOT EXISTS (SELECT 1 FROM ${named} b WHERE b.side = ? AND b.pid = a.pid AND ${same('b.url', 'a.url')}) ORDER BY a.pid, a.url`
  );
  const target = db.prepare(`SELECT id, verdict FROM audit_link_targets WHERE audit_id = ? AND ${same('url', '?')}`);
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

/**
 * Two lists of a page. A list cut short still says for certain:
 * - an address in the later list and not in a whole earlier one is new, and one
 *   in the earlier list and not in a whole later one is gone;
 * - when the count rose by three, three or more are new, whichever they are.
 */
function compareLists(db: Database.Database, ruleId: string, rule: ListRule, pages: readonly StayedPage[], now: Side, was: Side, found: Map<number, AddressChange>): void {
  const [nowDetails, wasDetails] = [detailsReader(db, ruleId, now), detailsReader(db, ruleId, was)];
  const key = was.storedAs === undefined ? (value: string) => value : onSite(was.storedAs);
  for (const page of pages) {
    const after = listOf(rule, nowDetails(page, page.now_id), key);
    const before = listOf(rule, wasDetails(page, page.was_id), key);
    if (!after || !before) {
      found.set(page.pid, unknown(!after && !before ? 'neither audit kept the addresses' : `the ${after ? 'earlier' : 'later'} audit did not keep the addresses`));
      continue;
    }
    const added = missingFrom(before, after);
    const gone = missingFrom(after, before);
    const unnamed = (more: number, named: readonly string[]) => Math.max(0, more - named.length);
    const [addedUnnamed, goneUnnamed] = [unnamed(atLeast(before, after), added.certain), unnamed(atLeast(after, before), gone.certain)];
    const whole = before.whole && after.whole;
    // Which ones the check could not settle was not kept, only how many
    const doubt = added.open || gone.open;
    if (whole && !doubt && added.certain.length + gone.certain.length === 0) continue;
    found.set(page.pid, {
      added: added.certain,
      gone: gone.certain,
      ...(addedUnnamed > 0 && { addedUnnamed }),
      ...(goneUnnamed > 0 && { goneUnnamed }),
      ...(whole
        ? doubt && { unknown: 'one of the crawls could not check every address on the page' }
        : { unknown: !before.whole && !after.whole ? 'neither audit kept all of the addresses' : `the ${before.whole ? 'later' : 'earlier'} audit did not keep all of the addresses` }),
    });
  }
}

interface AddressList {
  /** The address by what it is compared by */
  values: Map<string, string>;
  /** How many the check counted */
  count: number;
  /** `values` has all of them */
  whole: boolean;
  /** How many more it met on the page and could not settle: any of them may be broken too */
  unsettled: number;
}

/** What `list` has and `other` has not: `certain` when the other crawl would have named it */
function missingFrom(other: AddressList, list: AddressList): { certain: string[]; open: boolean } {
  const missing = [...list.values].filter(([key]) => !other.values.has(key)).map(([, value]) => value);
  const settled = other.whole && other.unsettled === 0;
  return { certain: settled ? missing : [], open: !settled && missing.length > 0 };
}

/** How many of `list`, at the least, were not broken in the crawl of `other`: all that it cannot have had */
const atLeast = (other: AddressList, list: AddressList): number => list.count - other.count - other.unsettled;

/** The addresses a finding holds; null when it holds none that can be read */
function listOf(rule: ListRule, stored: Stored | null, key: (value: string) => string): AddressList | null {
  const count = stored?.details['brokenCount'];
  const list = stored?.details[rule.list];
  if (!stored || typeof count !== 'number' || !Array.isArray(list)) return null;
  const values = stored.all ?? list.map((entry: unknown) => (rule.value === null ? entry : (entry as Record<string, unknown> | null)?.[rule.value]));
  if (!values.every((value): value is string => typeof value === 'string')) return null;
  return {
    values: new Map(values.map((value) => [key(rule.prefix + value), rule.prefix + value])),
    count,
    whole: values.length === count,
    unsettled: rule.unsure.reduce((sum, name) => sum + Number(stored.details[name] ?? 0), 0),
  };
}
