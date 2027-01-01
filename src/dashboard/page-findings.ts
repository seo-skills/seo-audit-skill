/**
 * The findings of one page of a stored audit, from its own rows: what
 * `seomator report --url` prints and MCP's `get_findings` answers with a url,
 * so the two cannot say different things of a page.
 */
import { reportRank, type Finding } from '../reporters/findings.js';
import { isIgnoredByConfig } from '../rules/overrides.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import type { AuditDetail, RuleSummary } from './contract.js';
import { getPageDetail, type PageDetailDto } from './pages.js';

export interface PageFindings {
  found: PageDetailDto;
  /** Fails, warnings and checks that took no reading, in the order of the whole audit's report */
  findings: Finding[];
  /** Findings `[rules.override]` hides */
  hidden: number;
  /** Why these are not all there could be; null for a page every rule had its turn on */
  notice: string | null;
}

/** The stored rules of an audit, by id */
export const rulesOf = (detail: AuditDetail): Map<string, RuleSummary> =>
  new Map(detail.result.categoryResults.flatMap(({ results }) => results as RuleSummary[]).map((rule) => [rule.ruleId, rule]));

function pageNotice({ page, notice }: PageDetailDto): string | null {
  if (!page) return notice;
  if (page.state === 'audited') return null;
  if (page.state === 'redirect') return `This URL redirects to ${page.finalUrl ?? page.redirectTarget}: only the redirect was checked. Ask for that URL for the findings of the page.`;
  const why = [page.state, page.statusCode ? `HTTP ${page.statusCode}` : '', page.error ?? ''].filter(Boolean).join(', ');
  return `The crawl got no page to check here (${why}), so no findings does not mean no problems.`;
}

/** Null when the audit does not have the page */
export function getPageFindings(db: AuditsDatabase, detail: AuditDetail, url: string, rules = rulesOf(detail)): PageFindings | null {
  const found = getPageDetail(db, detail.audit.auditId, url);
  if (!found) return null;
  const shown = found.issues.filter(({ ruleId }) => !rules.has(ruleId) || !isIgnoredByConfig(rules.get(ruleId)!));
  const findings = shown
    .map((issue): Finding => {
      const rule = rules.get(issue.ruleId);
      const measured = issue.status !== 'not-measured';
      const sample = (rule?.samplePages ?? []).filter((page) => (measured ? page.status === 'fail' || page.status === 'warn' : page.status === 'not-measured'));
      return {
        ruleId: issue.ruleId,
        ruleName: issue.ruleName,
        categoryId: issue.categoryId,
        categoryName: issue.categoryId,
        status: issue.status,
        message: issue.message,
        details: issue.details ?? undefined,
        pages: [...new Set([found.url, ...sample.map((page) => page.pageUrl)])],
        pageCount: rule?.affectedPages ?? 1,
        measuredPages: rule?.measuredPages ?? 1,
        // The rule's place in the whole audit, so that a page's list has the order of the site's
        priority: measured ? (rule?.priority ?? 0) : 0,
        advisory: issue.advisory,
        ...(issue.reason && { reason: issue.reason as Finding['reason'] }),
        ...(issue.adviceDiffers && { adviceDiffers: issue.adviceDiffers }),
      };
    })
    .sort((a, b) => reportRank(a) - reportRank(b) || b.priority - a.priority || a.ruleId.localeCompare(b.ruleId));
  return { found, findings, hidden: found.issues.length - shown.length, notice: pageNotice(found) };
}
