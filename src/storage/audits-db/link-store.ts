/**
 * Writing the links of an audit's pages.
 *
 * Three tables, because links repeat: a menu puts the same few dozen on every
 * page. `audit_link_targets` holds each linked URL once with what came of it,
 * `audit_links` each distinct link (URL, anchor, type, rel) once, and
 * `audit_link_edges` which page carries which of them, where. An edge is
 * three small numbers.
 *
 * `audits.links_state` says what an audit has: `complete`; `partial` while a
 * crawl runs and when it was cut short; `missing` when this version stored it
 * without them; NULL when an older one did.
 */
import type Database from 'better-sqlite3';
import type { AuditLinks, LinkTarget, PageLink } from '../../site/page-links.js';
import { LINK_TYPES } from './links-model.js';

export type LinksState = 'complete' | 'partial' | 'missing';

/** `audit_links.flags` */
export const LINK_FLAGS = { nofollow: 1, sponsored: 2, ugc: 4, navigation: 8 } as const;

/**
 * Most row ids remembered while a crawl is written. Past it they are
 * forgotten and looked up again (URLs) or stored once more (links), which
 * costs a few rows and never a wrong answer.
 */
const REMEMBERED = 50_000;

export function setLinksState(db: Database.Database, auditId: number, state: LinksState | null): void {
  // Whoever stores an audit's links now counts them the way `linkingPageCount` does
  db.prepare('UPDATE audits SET links_state = ?, link_counts = 1 WHERE id = ?').run(state, auditId);
}

export class LinkStore {
  private targets = new Map<string, number>();
  private links = new Map<string, number>();
  private readonly statements;

  constructor(
    db: Database.Database,
    /** `audits.id` */
    private readonly auditId: number
  ) {
    this.statements = {
      // The no-op update makes RETURNING answer for a row that exists
      target: db.prepare(`
        INSERT INTO audit_link_targets (audit_id, url, internal) VALUES (?, ?, ?)
        ON CONFLICT(audit_id, url) DO UPDATE SET internal = internal
        RETURNING id
      `),
      link: db.prepare('INSERT INTO audit_links (audit_id, target_id, type, flags, anchor) VALUES (?, ?, ?, ?, ?)'),
      edge: db.prepare('INSERT INTO audit_link_edges (page_id, position, link_id) VALUES (?, ?, ?)'),
      settle: db.prepare(`
        UPDATE audit_link_targets
        SET page_id = (SELECT id FROM audit_pages WHERE audit_id = @audit AND position = @page),
            verdict = @check, status = @status, redirects_to = @redirectsTo, reason = @reason
        WHERE audit_id = @audit AND url = @url
      `),
    };
  }

  /** Store the links of one page. Call it once per page, inside a transaction. */
  writePage(pageId: number, links: readonly PageLink[]): void {
    links.forEach((link, position) => this.statements.edge.run(pageId, position, this.link(link)));
  }

  /** Store what the run learned about each linked URL */
  settle(targets: readonly LinkTarget[]): void {
    for (const { url, page, check, status, redirectsTo, reason } of targets) {
      this.statements.settle.run({ audit: this.auditId, url, page, check, status, redirectsTo, reason });
    }
  }

  /** Drop the row ids remembered from a transaction that was rolled back */
  forget(): void {
    this.targets.clear();
    this.links.clear();
  }

  private link({ url, internal, type, anchor, ...rel }: PageLink): number {
    let flags = 0;
    for (const [name, bit] of Object.entries(LINK_FLAGS)) if (rel[name as keyof typeof LINK_FLAGS]) flags |= bit;
    const kind = LINK_TYPES.indexOf(type);
    // No URL holds a space once it is parsed, so the parts cannot run together
    const key = `${kind} ${flags} ${url} ${anchor}`;
    let id = this.links.get(key);
    if (id === undefined) {
      id = Number(this.statements.link.run(this.auditId, this.target(url, internal), kind, flags, anchor).lastInsertRowid);
      if (this.links.size >= REMEMBERED) this.links.clear();
      this.links.set(key, id);
    }
    return id;
  }

  private target(url: string, internal: boolean): number {
    let id = this.targets.get(url);
    if (id === undefined) {
      ({ id } = this.statements.target.get(this.auditId, url, internal ? 1 : 0) as { id: number });
      if (this.targets.size >= REMEMBERED) this.targets.clear();
      this.targets.set(url, id);
    }
    return id;
  }
}

/** Store the links of an audit that is saved in one go, after its pages. Call it inside a transaction. */
export function writeAuditLinks(db: Database.Database, auditId: number, links: AuditLinks | undefined): void {
  if (!links) return setLinksState(db, auditId, 'missing');
  const store = new LinkStore(db, auditId);
  const pageAt = db.prepare('SELECT id FROM audit_pages WHERE audit_id = ? AND position = ?').pluck();
  for (const [position, list] of links.pages) {
    const pageId = pageAt.get(auditId, position) as number | undefined;
    if (pageId !== undefined) store.writePage(pageId, list);
  }
  store.settle(links.targets);
  setLinksState(db, auditId, 'complete');
}

/**
 * Match the linked URLs of a crawl that was cut short with the pages it
 * stored. Only a finished crawl knows which other spellings lead to a page,
 * so only the exact address is matched; the rest stays unchecked.
 */
export function matchTargetsToPages(db: Database.Database, auditId: number): void {
  db.prepare(`
    UPDATE audit_link_targets
    SET page_id = p.id, status = NULLIF(p.status_code, 0),
        redirects_to = CASE WHEN p.redirects > 0 THEN p.final_url END,
        verdict = CASE WHEN p.state = 'redirect-loop' THEN 'broken'
                       WHEN p.state IN ('error', 'rate-limited') OR p.status_code IS NULL THEN 'unverified'
                       WHEN p.status_code IN (404, 410) OR (p.status_code BETWEEN 500 AND 599 AND p.status_code <> 503) THEN 'broken'
                       WHEN p.status_code >= 400 THEN 'unverified' ELSE 'ok' END,
        reason = CASE WHEN p.state = 'redirect-loop' THEN 'redirects in a loop'
                      WHEN p.status_code = 503 THEN 'unavailable (HTTP 503)'
                      WHEN p.state = 'rate-limited' THEN 'rate-limited (HTTP ' || p.status_code || ')'
                      WHEN p.state = 'error' OR p.status_code IS NULL THEN COALESCE(p.error, 'no response')
                      WHEN p.status_code BETWEEN 500 AND 599 THEN 'HTTP ' || p.status_code || ' (server error)'
                      WHEN p.status_code IN (404, 410) THEN 'HTTP ' || p.status_code
                      WHEN p.status_code >= 400 THEN 'refused (HTTP ' || p.status_code || ')' END
    FROM audit_pages p
    WHERE audit_link_targets.audit_id = @audit AND audit_link_targets.verdict IS NULL
      AND p.audit_id = @audit AND p.url = audit_link_targets.url
  `).run({ audit: auditId });
}

/** Remove an audit's links; its edges go with its pages */
export function clearLinks(db: Database.Database, auditId: number): void {
  db.prepare('DELETE FROM audit_links WHERE audit_id = ?').run(auditId);
  db.prepare('DELETE FROM audit_link_targets WHERE audit_id = ?').run(auditId);
}
