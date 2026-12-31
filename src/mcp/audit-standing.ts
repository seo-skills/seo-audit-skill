/**
 * Which audit an answer is of, and how much of the site it read. An answer
 * about half a crawl says that it is one: "no findings" there is not "no
 * problems".
 */
import type { AuditDetail } from '../dashboard/contract.js';
import { interruptedLine } from '../reporters/interrupted.js';

/** What to know of an audit that did not finish, or left URLs it knew of; null for a whole one */
export function unfinished({ result }: AuditDetail): string | null {
  const line = interruptedLine(result);
  const left = result.coverage?.notFetched ?? 0;
  const said = [
    ...(result.warnings ?? []),
    line && `${line}.`,
    left > 0 && `The crawl left ${left} known ${left === 1 ? 'URL' : 'URLs'} unfetched, so nothing is known about ${left === 1 ? 'it' : 'them'}.`,
  ].filter(Boolean);
  return said.length > 0 ? said.join(' ') : null;
}

/** Where the report of `get_audit` comes from, and the tools that read the rest of that audit */
export function sourceOf(detail: AuditDetail) {
  const { audit, result } = detail;
  const { auditId, domain, startUrl, status, startedAt, completedAt, crawl, pagesAudited, run } = audit;
  const { origin, coverage } = result;
  const { maxPages, includeSubdomains, hosts, categories } = run ?? {};
  const { attempted, notFetched, failed } = coverage ?? {};
  const notice = unfinished(detail);
  return {
    auditId,
    domain,
    url: startUrl,
    engineVersion: origin?.engineVersion ?? null,
    status,
    startedAt,
    completedAt,
    scope: {
      kind: crawl ? 'crawl' : 'page',
      pagesAudited,
      ...Object.fromEntries(Object.entries({ attempted, notFetched, failed, maxPages, includeSubdomains, hosts, categories }).filter(([, value]) => value !== undefined && !(Array.isArray(value) && value.length === 0))),
    },
    ...(origin?.previousAuditId && { previousAuditId: origin.previousAuditId }),
    ...(notice && { notice }),
    // The report names shell commands; these answer the same from here
    tools: {
      findings: { tool: 'get_findings', arguments: { id: auditId } },
      ...(pagesAudited > 0 && origin?.commands?.links && { brokenLinks: { tool: 'get_links', arguments: { id: auditId } } }),
      ...(origin?.previousAuditId && { compare: { tool: 'compare_audits', arguments: { a: auditId, b: origin.previousAuditId } } }),
    },
  };
}
