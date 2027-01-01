/**
 * What a report says of where it comes from, for a stored audit. The one place
 * that writes the commands, so every surface offers the same ones, and only
 * those that have something to answer with.
 *
 * A command holds nothing but audit ids: a reader copies it into a shell, and
 * an address of the audited site has no place there.
 */
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { isCrawl } from '../storage/audits-db/audit-kinds.js';
import { getLinksState, readLinkTargets } from '../storage/audits-db/links.js';
import { hasPageRows } from '../storage/audits-db/page-explorer.js';
import type { HydratedAudit } from '../storage/types.js';
import { REPORTED_PAGES, REPORTED_TARGETS } from '../reporters/internal-links-section.js';
import { PAGE_PLACEHOLDER, RULE_PLACEHOLDER, type AuditOrigin, type AuditResult } from '../types.js';

/** What only the database knows of an audit and its reports show: where it comes from, and its broken internal links */
export function storedFacts(db: AuditsDatabase, audit: HydratedAudit): Pick<AuditResult, 'origin' | 'brokenInternalLinks'> {
  const origin = originOf(db, audit);
  if (!origin.commands?.links) return { origin };
  const { total, rows } = readLinkTargets(db.getDb(), audit.id, { scope: 'internal', limit: REPORTED_TARGETS, sources: REPORTED_PAGES });
  return {
    origin,
    brokenInternalLinks: {
      total,
      targets: rows.map(({ target, carriers, sources }) => ({ url: target.url, reason: target.reason ?? 'no response', pages: sources.map(({ url }) => url), pageCount: carriers })),
    },
  };
}

export function originOf(db: AuditsDatabase, audit: HydratedAudit): AuditOrigin {
  const { id, auditId, domain, status, engineVersion } = audit;
  const raw = db.getDb();
  const links = getLinksState(raw, id);
  // A crawl that was cut short has the scores of a part of the site: nothing to set beside a whole one
  const previousAuditId = status === 'completed' ? db.getPreviousAudit(domain, auditId)?.auditId : undefined;
  return {
    engineVersion: engineVersion || null,
    auditId,
    crawl: isCrawl(audit),
    ...(previousAuditId && { previousAuditId }),
    commands: {
      findings: `seomator report ${auditId} --format json --all-findings -o ${auditId}-findings.json`,
      page: `seomator report ${auditId} --url ${PAGE_PLACEHOLDER} --format json`,
      ...(hasPageRows(raw, id) && { pages: `seomator pages ${auditId} --filter issue=${RULE_PLACEHOLDER} --columns url --format csv` }),
      ...(links !== null && links !== 'missing' && { links: `seomator links ${auditId} --broken --format json` }),
      ...(previousAuditId && { compare: `seomator compare --from ${previousAuditId} --to ${auditId}` }),
    },
  };
}
