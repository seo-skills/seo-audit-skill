/**
 * On which pages of a pair the HTML is the same in both audits.
 *
 * Where it is, whatever a rule read from the HTML and nothing else can only
 * differ because the reading did: with SEOmator's version, or its settings.
 *
 * "The same" is what `seomator diff --html` calls the same (`diff/same-page.ts`):
 * a page rarely comes twice byte for byte, since tokens and build ids differ on
 * every request. HTML that is not stored in both audits is never the same, and
 * never changed either: it is not known.
 */
import type Database from 'better-sqlite3';
import { RENDERED_HTML_RULES, SERVED_HTML_RULES } from '../../audit/html-rules.js';
import { needsDiff, samePage } from '../../diff/same-page.js';
import { PAGE_METRICS } from '../../pages/page-metrics.js';
import type { HtmlStore, PageDocuments } from '../html-store.js';

/** What a reading was made from: the HTML as served, or the DOM of a rendered page as well */
export type ReadFrom = 'served' | 'rendered';

/** What a rule reads when that is the page's HTML alone; null for every other rule */
export const ruleReads = (ruleId: string): ReadFrom | null => (SERVED_HTML_RULES.has(ruleId) ? 'served' : RENDERED_HTML_RULES.has(ruleId) ? 'rendered' : null);

const RULE_OF = new Map(PAGE_METRICS.map(({ name, ruleId }) => [name, ruleId]));
/** Read from the HTML outside the rules, or by a rule that reads other things for its verdict */
const COUNTED_IN_HTML: ReadonlySet<string> = new Set(['title', 'description', 'h1', 'words', 'content', 'size_bytes', 'images', 'external_links', 'external_scripts', 'external_stylesheets']);

/** The same for a fact or a number of a page. A canonical can come from a header */
export const valueReads = (name: string): ReadFrom | null => (COUNTED_IN_HTML.has(name) ? 'served' : ruleReads(RULE_OF.get(name) ?? ''));

/** true: the same. false: not the same. null: not known */
export type Same = boolean | null;

/** A page of both audits, and what they stored of its answer */
export interface PagePair {
  pid: number;
  /** Its address in each audit */
  url: string;
  previousUrl: string;
  /** Status, content type and indexability are the same: a page that answers differently did change */
  alike: boolean;
  /** Whether a browser rendered it in each */
  rendered: boolean;
  previousRendered: boolean;
}

/**
 * Bytes of HTML read in pairs at most, for one comparison: one or two seconds.
 * Pages past it are not known. Pages that are the same byte for byte cost nothing.
 */
const MOST_BYTES = 120_000_000;
/** A page with generated styles takes this many times as long to compare */
const DIFF_COST = 8;

export class SameHtml {
  private left: number;
  private stored: { now: Map<string, PageDocuments>; was: Map<string, PageDocuments> } | undefined;
  private readonly known = new Map<string, Same>();

  /** @param auditIds - The later audit's and the earlier one's */
  constructor(
    private readonly html: HtmlStore,
    private readonly auditIds: { now: string; was: string },
    mostBytes = MOST_BYTES
  ) {
    this.left = mostBytes;
  }

  /** @param whatever - Compare it though the limit is reached: for one page asked for by name */
  of(page: PagePair, from: ReadFrom, whatever = false): Same {
    if (!page.alike) return false;
    // An address is part of what is read: a link is internal, a canonical names the page itself
    if (page.url !== page.previousUrl) return null;
    const served = this.compare(page.url, 'source', whatever);
    if (from === 'served' || served !== true) return served;
    if (!page.rendered && !page.previousRendered) return true;
    return page.rendered && page.previousRendered ? this.compare(page.url, 'rendered', whatever) : null;
  }

  private compare(url: string, kind: 'source' | 'rendered', whatever: boolean): Same {
    const key = `${kind} ${url}`;
    const known = this.known.get(key);
    if (known !== undefined && !(known === null && whatever)) return known;
    let same: Same = null;
    try {
      same = this.read(url, kind, whatever);
    } catch {
      // A store that is locked or damaged says nothing about the page
    }
    this.known.set(key, same);
    return same;
  }

  private read(url: string, kind: 'source' | 'rendered', whatever: boolean): Same {
    this.stored ??= { now: this.html.documents(this.auditIds.now), was: this.html.documents(this.auditIds.was) };
    const [now, was] = [this.stored.now.get(url), this.stored.was.get(url)];
    const [id, previousId] = [now?.[kind], was?.[kind]];
    if (!now || !was || id == null || previousId == null) return null;
    if (id === previousId) return true;
    const bytes = now.bytes + was.bytes;
    if (!whatever && this.left < bytes) return null;
    this.left -= bytes;
    const [after, before] = [this.html.page(this.auditIds.now, url, kind)?.html, this.html.page(this.auditIds.was, url, kind)?.html];
    if (after === undefined || before === undefined) return null;
    if (needsDiff(before, after)) {
      if (!whatever && this.left < bytes * DIFF_COST) return null;
      this.left -= bytes * DIFF_COST;
    }
    return samePage(before, after);
  }
}

/** Pages both audits have, and whether they answered alike. An audit without page data has none */
export function pagePairs(db: Database.Database, table: string, where: string): PagePair[] {
  const rows = db
    .prepare(
      `SELECT p.pid, p.url, w.url AS previousUrl,
         p.now_self AND p.was_self AND n.status_code IS w.status_code AND n.content_type IS w.content_type
           AND n.indexability IS w.indexability AND n.indexability_reason IS w.indexability_reason AS alike,
         COALESCE(n.render_state = 'done', 0) AS rendered, COALESCE(w.render_state = 'done', 0) AS previousRendered
       FROM ${table} p JOIN audit_pages n ON n.id = p.now_id JOIN audit_pages w ON w.id = p.was_id
       WHERE ${where} ORDER BY p.pid`
    )
    .all() as Array<Omit<PagePair, 'alike' | 'rendered' | 'previousRendered'> & Record<'alike' | 'rendered' | 'previousRendered', number>>;
  return rows.map((row) => ({ ...row, alike: row.alike === 1, rendered: row.rendered === 1, previousRendered: row.previousRendered === 1 }));
}
