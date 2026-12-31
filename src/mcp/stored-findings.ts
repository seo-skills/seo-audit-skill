/**
 * The answer of `get_findings`.
 *
 * Without a page, a finding is one rule over the whole audit: its count is of
 * every page, its page list is a sample. With a page, the findings are the
 * rows stored for that page, all of them, whatever the samples hold. An answer
 * that is not the whole of something says so, and says what gives the rest:
 * an agent reads a missing row as "no problem here".
 */
import { getPageDetail, type PageDetailDto } from '../dashboard/pages.js';
import type { AuditDetail, RuleSummary } from '../dashboard/contract.js';
import { getRulePages } from '../dashboard/queries.js';
import { collectFindings, reportRank, type Finding } from '../reporters/findings.js';
import { getFixSuggestion } from '../reporters/fix-suggestions.js';
import { imageAdvice } from '../reporters/image-names.js';
import { isIgnoredByConfig } from '../rules/overrides.js';
import { listRuleFindingPages, type FindingStatus } from '../storage/audits-db/finding-pages.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { PageQueryError } from '../storage/audits-db/page-explorer-model.js';
import { shortened } from './short-details.js';

export interface FindingsQuery {
  ruleId?: string | undefined;
  url?: string | undefined;
  status?: FindingStatus | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
  pageLimit?: number | undefined;
  pageOffset?: number | undefined;
}

const RENDER_HINT = 'Run the audit again with render: true, or with the option the message names, to take this reading.';

/** Rules whose stored details name the first broken links alone; the link list has them all */
const LINK_RULES: Record<string, 'internal' | 'external'> = { 'links-broken-internal': 'internal', 'links-external-valid': 'external' };

const pagesOf = (n: number): string => `${n} ${n === 1 ? 'page' : 'pages'}`;

/** The stored rules the config does not hide, by id */
function rulesOf(detail: AuditDetail): Map<string, RuleSummary> {
  return new Map(detail.result.categoryResults.flatMap(({ results }) => results as RuleSummary[]).map((rule) => [rule.ruleId, rule]));
}

const notMeasuredOn = (rule: RuleSummary | undefined): number => (rule ? rule.totalPages - rule.measuredPages : 0);

/** One finding as it is sent; `whole` leaves its details as they are stored */
function row(f: Finding, about: string | undefined, rule: RuleSummary | undefined, whole: boolean) {
  const unmeasured = f.status === 'not-measured';
  const { details, cut } = shortened(f.details, about, whole);
  const failed = rule?.failedPages ?? 0;
  const warned = (rule?.affectedPages ?? 0) - failed;
  const notMeasured = notMeasuredOn(rule);
  const pages = f.pages.slice(0, 20);
  const all = unmeasured ? notMeasured : f.pageCount;
  const linkScope = LINK_RULES[f.ruleId];
  const { brokenCount, brokenLinks } = f.details ?? {};
  const moreLinks = linkScope && about && typeof brokenCount === 'number' && Array.isArray(brokenLinks) && brokenCount > brokenLinks.length;
  return {
    ruleId: f.ruleId,
    category: f.categoryId,
    status: f.status,
    message: f.message,
    pageCount: f.pageCount,
    pages,
    priority: Math.round(f.priority * 100) / 100,
    advisory: f.advisory,
    ...(rule && { failedPages: failed, warnedPages: warned }),
    ...(notMeasured > 0 && { notMeasuredPages: notMeasured }),
    ...(pages.length < all && { pagesTruncated: true }),
    // Advice on a problem nobody measured would read as one that was found
    ...(!unmeasured && { fix: imageAdvice(f) ?? getFixSuggestion(f.ruleId) }),
    ...(about !== undefined && { detailsOf: about }),
    ...(details && { details }),
    ...(cut && { detailsCut: cut }),
    ...(moreLinks && {
      detailsNote: `${brokenLinks.length} of ${brokenCount} broken links. For all: get_links with url "${about}", direction "out", check "broken" and scope "${linkScope}".`,
    }),
    ...((f.reason === 'needs-render' || f.reason === 'not-requested') && { reason: f.reason, hint: RENDER_HINT }),
  };
}

/** Rules with pages of a status their finding does not show, or that have no finding: left out, those pages would read as clean */
function alsoOnSomePages(rules: Map<string, RuleSummary>, { ruleId, status }: FindingsQuery): Array<{ ruleId: string; status: FindingStatus; pages: number }> {
  return [...rules.values()].flatMap((rule): Array<{ ruleId: string; status: FindingStatus; pages: number }> => {
    if ((ruleId && rule.ruleId !== ruleId) || isIgnoredByConfig(rule)) return [];
    const failed = rule.failedPages ?? 0;
    const warned = (rule.affectedPages ?? 0) - failed;
    if (status === 'warn') return failed > 0 && warned > 0 ? [{ ruleId: rule.ruleId, status, pages: warned }] : [];
    if (status === 'fail' || rule.notMeasured || notMeasuredOn(rule) === 0) return [];
    // Without a filter, a rule that is listed has the count on its finding
    if (status === undefined && rule.affectedPages > 0) return [];
    return [{ ruleId: rule.ruleId, status: 'not-measured', pages: notMeasuredOn(rule) }];
  });
}

/** What an empty answer about one rule means */
function nothingFound(id: string, ruleId: string, rule: RuleSummary | undefined): string {
  if (!rule) return `Audit ${id} has no result of a rule "${ruleId}": it did not run, which does not mean it passed. list_rules has every id.`;
  if (isIgnoredByConfig(rule)) return `[rules.override] in the config of this audit hides ${ruleId}; it has findings on ${pagesOf(rule.affectedPages)}.`;
  const failed = rule.failedPages ?? 0;
  const passed = rule.measuredPages - rule.affectedPages;
  return `${ruleId} passed on ${pagesOf(passed)}, warned on ${rule.affectedPages - failed}, failed on ${failed} and was not measured on ${notMeasuredOn(rule)}.`;
}

/** The pages of one rule, each with what it said there */
function rulePages(db: AuditsDatabase, detail: AuditDetail, rule: RuleSummary, { status, pageLimit = 50, pageOffset = 0 }: FindingsQuery) {
  const statuses: FindingStatus[] = status ? [status] : rule.affectedPages > 0 ? ['fail', 'warn'] : ['not-measured'];
  const { total, pages } = listRuleFindingPages(db.getDb(), detail.audit.id, rule.ruleId, statuses, pageLimit, pageOffset);
  const next = pageOffset + pages.length < total && pages.length > 0 ? pageOffset + pages.length : null;
  return {
    ruleId: rule.ruleId,
    statuses,
    total,
    offset: pageOffset,
    truncated: next !== null,
    ...(next !== null && { nextPageOffset: next }),
    pages,
  };
}

/** Why the findings of a page are not all there could be; null for a page every rule had its turn on */
function pageNotice({ page, notice }: PageDetailDto): string | null {
  if (!page) return notice;
  if (page.state === 'audited') return null;
  if (page.state === 'redirect') return `This URL redirects to ${page.finalUrl ?? page.redirectTarget}: only the redirect was checked. Ask for that URL for the findings of the page.`;
  const why = [page.state, page.statusCode ? `HTTP ${page.statusCode}` : '', page.error ?? ''].filter(Boolean).join(', ');
  return `The crawl got no page to check here (${why}), so no findings does not mean no problems.`;
}

/** The findings of one page, from its own rows */
function onPage(db: AuditsDatabase, detail: AuditDetail, url: string, query: FindingsQuery) {
  const { auditId } = detail.audit;
  const found = getPageDetail(db, auditId, url);
  if (!found) return null;
  const rules = rulesOf(detail);
  const shown = found.issues.filter(({ ruleId }) => !rules.has(ruleId) || !isIgnoredByConfig(rules.get(ruleId)!));
  const hidden = found.issues.length - shown.length;
  const count = (status: FindingStatus) => shown.filter((issue) => issue.status === status).length;
  const findings = shown
    .filter((issue) => (!query.ruleId || issue.ruleId === query.ruleId) && (!query.status || issue.status === query.status))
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
      };
    })
    .sort((a, b) => reportRank(a) - reportRank(b) || b.priority - a.priority || a.ruleId.localeCompare(b.ruleId));

  const notices = [pageNotice(found)];
  if (query.ruleId && !shown.some(({ ruleId }) => ruleId === query.ruleId)) {
    const rule = rules.get(query.ruleId);
    if (!rule || isIgnoredByConfig(rule)) notices.push(nothingFound(auditId, query.ruleId, rule));
    else {
      const passed = getRulePages(db, auditId, query.ruleId, { limit: -1 })?.pages.some((page) => page.pageUrl === found.url);
      notices.push(passed ? `${query.ruleId} passed on this page.` : `The audit does not say whether ${query.ruleId} passed or was skipped on this page.`);
    }
  }
  const notice = notices.filter(Boolean).join(' ');
  return {
    findings,
    rules,
    about: () => found.url,
    extra: {
      page: {
        url: found.url,
        ...(found.page && { state: found.page.state, statusCode: found.page.statusCode }),
        failed: count('fail'),
        warned: count('warn'),
        notMeasured: count('not-measured'),
        passed: found.passed,
        ...(hidden > 0 && { hiddenByConfig: hidden }),
      },
      ...(notice && { notice }),
    },
  };
}

/** The findings of the whole audit, one per rule */
function onSite(db: AuditsDatabase, detail: AuditDetail, query: FindingsQuery) {
  const rules = rulesOf(detail);
  const findings = collectFindings(detail.result).filter((f) => (!query.ruleId || f.ruleId === query.ruleId) && (!query.status || f.status === query.status));
  const rule = query.ruleId ? rules.get(query.ruleId) : undefined;
  const also = alsoOnSomePages(rules, query);
  const wantsPages = query.pageLimit !== undefined || query.pageOffset !== undefined;
  return {
    findings,
    rules,
    // A stored finding speaks with the words of its worst page
    about: (f: Finding) => f.pages[0] ?? detail.result.url,
    extra: {
      ...(query.ruleId && findings.length === 0 && { notice: nothingFound(detail.audit.auditId, query.ruleId, rule) }),
      ...(also.length > 0 && { alsoOnSomePages: also }),
      ...(wantsPages && rule && !isIgnoredByConfig(rule) && { rulePages: rulePages(db, detail, rule, query) }),
    },
  };
}

/**
 * Null when the audit does not have the page asked for
 *
 * @throws {PageQueryError} For parameters that do not go together
 */
export function storedFindings(db: AuditsDatabase, detail: AuditDetail, query: FindingsQuery) {
  if ((query.pageLimit ?? query.pageOffset) !== undefined && (!query.ruleId || query.url)) {
    throw new PageQueryError('pageLimit and pageOffset list the pages of one rule.', 'Pass ruleId with them, and no url.');
  }
  const answer = query.url ? onPage(db, detail, query.url, query) : onSite(db, detail, query);
  if (!answer) return null;
  const { findings, rules, about, extra } = answer;
  const offset = query.cursor ? Number.parseInt(query.cursor, 10) || 0 : 0;
  const size = query.limit ?? 50;
  const next = offset + size < findings.length ? String(offset + size) : null;
  const rows = findings.slice(offset, offset + size).map((f) => row(f, about(f), rules.get(f.ruleId), query.ruleId !== undefined));
  return {
    total: findings.length,
    truncated: next !== null,
    ...(next !== null && { cursor: next }),
    ...extra,
    findings: rows,
    ...(rows.some((r) => r.pagesTruncated) && {
      pagesHint: 'pagesTruncated: pages has the first few of the pageCount pages (of notMeasuredPages for a not-measured finding). For all of them: get_findings with ruleId, status "not-measured" if that is the finding\'s, pageLimit, and no url.',
    }),
    ...(rows.some((r) => r.detailsCut) && { detailsHint: 'detailsCut names what was left out of details. For all of it: get_findings with the ruleId, and detailsOf as url.' }),
  };
}
