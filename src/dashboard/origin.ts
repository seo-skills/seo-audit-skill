/**
 * What a report says of where it comes from, for a stored audit. The one place
 * that writes the commands, so every surface offers the same ones, and only
 * those that have something to answer with.
 *
 * A command holds nothing but audit ids: a reader copies it into a shell, and
 * an address of the audited site has no place there.
 */
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { getLinksState } from '../storage/audits-db/links.js';
import { hasPageRows } from '../storage/audits-db/page-explorer.js';
import type { HydratedAudit } from '../storage/types.js';
import { RULE_PLACEHOLDER, type AuditOrigin } from '../types.js';

export function originOf(db: AuditsDatabase, audit: HydratedAudit): AuditOrigin {
  const { id, auditId, domain, status, engineVersion } = audit;
  const raw = db.getDb();
  const links = getLinksState(raw, id);
  // A crawl that was cut short has the scores of a part of the site: nothing to set beside a whole one
  const previousAuditId = status === 'completed' ? db.getPreviousAudit(domain, auditId)?.auditId : undefined;
  return {
    engineVersion: engineVersion || null,
    auditId,
    ...(previousAuditId && { previousAuditId }),
    commands: {
      findings: `seomator report ${auditId} --format json --all-findings`,
      ...(hasPageRows(raw, id) && { pages: `seomator pages ${auditId} --filter issue=${RULE_PLACEHOLDER} --columns url --format csv` }),
      ...(links !== null && links !== 'missing' && { links: `seomator links ${auditId} --broken --format json` }),
      ...(previousAuditId && { compare: `seomator compare --from ${previousAuditId} --to ${auditId}` }),
    },
  };
}
