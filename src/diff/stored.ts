/**
 * What changed on a page between two stored audits: finds the two documents
 * in the HTML store, or says in words why one of them is not there.
 *
 * Shared by `seomator diff`, the dashboard's `/api/audits/:id/html/diff` and
 * the desktop app's `db:page-diff`, which all return {@link StoredPageDiff}.
 */
import { stripUserinfo } from '../crawler/url-filter.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { previousOfKind } from '../storage/audits-db/audit-kinds.js';
import type { HtmlState, StoredPageHtml } from '../storage/html-store.js';
import type { AuditStatus, HydratedAudit } from '../storage/types.js';
import { diffPages, type PageDiff, type PageDiffOptions } from './page-diff.js';

/** `source`: the HTML as served. `rendered`: the DOM a browser made of it, on audits with `--render`. */
export type PageDocument = StoredPageHtml['kind'];

/** A stored audit that has a page's HTML */
export interface PageVersion {
  auditId: string;
  startedAt: string;
  status: AuditStatus;
  /** The page's address in that audit */
  url: string;
  /** Equal in two audits when the page is the same byte for byte */
  hash: string;
  rawBytes: number;
}

/** One side of a comparison */
export interface DiffSide {
  auditId: string;
  startedAt: string;
  status: AuditStatus;
  /** The page's address in this audit; null when its HTML is not there */
  url: string | null;
  html: HtmlState;
}

export interface StoredPageDiff {
  url: string;
  document: PageDocument;
  /** The older audit; null when there is none to compare with */
  before: DiffSide | null;
  after: DiffSide;
  /** Null when either side's HTML is missing; `unavailable` says why */
  diff: PageDiff | null;
  unavailable: string | null;
}

export interface StoredPageDiffOptions extends Omit<PageDiffOptions, 'addresses'> {
  url: string;
  /** The newer audit */
  auditId: string;
  /** The older audit. Default: the last completed one before it that has this page's HTML. */
  against?: string;
  /** Default `source` */
  document?: PageDocument;
}

/** The forms an address is stored under: as given, as a browser writes it, with and without a last slash */
export function spellings(url: string): string[] {
  const forms = [url, stripUserinfo(url)];
  try {
    const parsed = new URL(stripUserinfo(url));
    parsed.hash = '';
    forms.push(parsed.href);
    if (parsed.pathname.length > 1) {
      parsed.pathname = parsed.pathname.endsWith('/') ? parsed.pathname.slice(0, -1) : `${parsed.pathname}/`;
      forms.push(parsed.href);
    }
  } catch {
    // Not an address: only an exact match can find it
  }
  return [...new Set(forms)];
}

/** A page's stored HTML, its address matched loosely (credentials, a last slash); null when it is not stored */
export function readStoredPage(db: AuditsDatabase, auditId: string, url: string, document: PageDocument = 'source'): StoredPageHtml | null {
  for (const form of spellings(url)) {
    const page = db.html.page(auditId, form, document);
    if (page) return page;
  }
  return null;
}

/** The audits that have this page's HTML, newest first */
export function listPageVersions(db: AuditsDatabase, url: string, document: PageDocument = 'source'): PageVersion[] {
  const seen = new Set<string>();
  const versions: PageVersion[] = [];
  for (const form of spellings(url)) {
    for (const { auditId, url: storedUrl, hash, rawBytes } of db.html.versions(form, document)) {
      const audit = seen.has(auditId) ? null : db.getAudit(auditId);
      seen.add(auditId);
      if (audit) versions.push({ auditId, startedAt: audit.startedAt.toISOString(), status: audit.status, url: storedUrl, hash, rawBytes });
    }
  }
  return versions.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/** Why a page's HTML is not there, in a sentence */
export function missingHtml(db: AuditsDatabase, auditId: string, url: string, document: PageDocument = 'source'): string {
  const { state, message } = db.html.status(auditId);
  if (state === 'removed' || state === 'not-stored') return `${message} (${auditId}).`;
  if (document === 'rendered' && readStoredPage(db, auditId, url)) {
    return `Audit ${auditId} has no rendered DOM of this page: it is stored on audits with --render.`;
  }
  return `Audit ${auditId} has no HTML of ${url}${message ? `. ${message}` : ''}.`;
}

/** What an audit got at this address when that was not the page itself: a redirect, an error, no answer */
export function notAPage(db: AuditsDatabase, audit: HydratedAudit, url: string): string | null {
  let page = null;
  for (const form of spellings(url)) if ((page = db.getPageByUrl(audit.id, form))) break;
  if (!page) return null;
  const { statusCode, redirects, redirectTarget, finalUrl, state, error } = page;
  const target = finalUrl ?? redirectTarget;
  const moved = redirects > 0 && target && !spellings(url).includes(target) ? `redirected to ${target}` : null;
  const failed = state === 'rate-limited' ? 'was refused by a rate limit' : statusCode && statusCode >= 400 ? `answered HTTP ${statusCode}` : !statusCode ? `gave no answer${error ? ` (${error})` : ''}` : null;
  if (!moved && !failed) return null;
  return `In audit ${audit.auditId} this address ${[moved, failed].filter(Boolean).join(' and ')}.`;
}

/**
 * Compare a page in one audit with the same page in an older one
 *
 * @returns Null when `auditId`, or a given `against`, is not a stored audit
 */
export function diffStoredPages(db: AuditsDatabase, options: StoredPageDiffOptions): StoredPageDiff | null {
  const { url, auditId, document = 'source' } = options;
  const current = db.getAudit(auditId);
  if (!current) return null;
  let previous: HydratedAudit | null = null;
  if (options.against !== undefined) {
    previous = db.getAudit(options.against);
    if (!previous) return null;
  } else {
    const earlier = listPageVersions(db, url, document).find(
      (one) => one.status === 'completed' && one.auditId !== auditId && one.startedAt <= current.startedAt.toISOString()
    );
    // With no HTML to compare, the audit before this one still tells why
    previous = earlier ? db.getAudit(earlier.auditId) : db.getPreviousAudit(current.domain, auditId);
  }

  const after = readStoredPage(db, auditId, url, document);
  const before = previous && readStoredPage(db, previous.auditId, url, document);
  const side = (audit: HydratedAudit, page: StoredPageHtml | null): DiffSide => ({
    auditId: audit.auditId,
    startedAt: audit.startedAt.toISOString(),
    status: audit.status,
    url: page?.url ?? null,
    html: db.html.status(audit.auditId).state,
  });
  const diff = before && after ? diffPages(before.html, after.html, { ...options, addresses: { before: before.url, after: after.url } }) : null;
  // A redirect's text is another page's, and an error's is no page's: said, or the diff reads as an edit
  const answers = [previous, current].flatMap((audit) => (audit && notAPage(db, audit, url)) || []).join(' ');
  if (diff && answers) diff.notice = diff.notice ? `${answers} ${diff.notice}` : answers;
  const why = (reason: string) => (answers ? `${answers} ${reason}` : reason);
  return {
    url,
    document,
    before: previous && side(previous, before),
    after: side(current, after),
    diff,
    unavailable: !after
      ? why(missingHtml(db, auditId, url, document))
      : !previous
        ? (previousOfKind(db.getDb(), current.id, { allKinds: true }) !== null
            ? "No earlier audit of this site has this page's HTML to compare with."
            : 'There is no earlier audit of this site to compare with.')
        : !before
          ? why(missingHtml(db, previous.auditId, url, document))
          : null,
  };
}
