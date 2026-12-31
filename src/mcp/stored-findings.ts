/**
 * The answer of `get_findings`.
 *
 * Without a page, a finding is one rule over the whole audit: its count is of
 * every page, its page list is a sample. With a page, the findings are the
 * rows stored for that page, all of them, whatever the samples hold. An answer
 * that is not the whole of something says so, and says what gives the rest:
 * an agent reads a missing row as "no problem here".
 */
import { getPageFindings, rulesOf } from '../dashboard/page-findings.js';
import type { AuditDetail, RuleSummary } from '../dashboard/contract.js';
import { getRulePages } from '../dashboard/queries.js';
import { collectFindings, type Finding } from '../reporters/findings.js';
import { byFixOrder } from '../reporters/fix-brief.js';
import { crawlBlockers } from '../reporters/crawl-blockers.js';
import { CAPPED_POINTS, roundPoints } from '../reporters/fix-first.js';
import { quotedBySite } from '../reporters/fix-quotes.js';
import { getFixSuggestion } from '../reporters/fix-suggestions.js';
import { countOfList } from '../reporters/listed-addresses.js';
import { isIgnoredByConfig } from '../rules/overrides.js';
import { listRuleFindingPages, type FindingStatus } from '../storage/audits-db/finding-pages.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { PageQueryError } from '../storage/audits-db/page-explorer-model.js';
import { unfinished } from './audit-standing.js';
import { cursorOffset, withinList } from './offsets.js';
import { shortened } from './short-details.js';

export interface FindingsQuery {
  ruleId?: string | undefined;
  url?: string | undefined;
  status?: FindingStatus | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
  pageLimit?: number | undefined;
  pageOffset?: number | undefined;
  sort?: 'points' | undefined;
}

const RENDER_HINT = 'Run the audit again with render: true, or with the option the message names, to take this reading.';

/** Rules whose stored details name the first broken links alone; the link list has them all */
const LINK_RULES: Record<string, 'internal' | 'external'> = { 'links-broken-internal': 'internal', 'links-external-valid': 'external' };

/** Where the entries a finding left out are to be found */
function restOf(ruleId: string, about: string | undefined): string {
  if (ruleId === 'images-broken') return 'For all: get_audit_files with check "broken", where each file names the pages that use it.';
  if (ruleId === 'links-broken-fragment') return `compare_audits with url "${about ?? "the page's address"}" names those that are new or gone since the audit before; for the others, read the page.`;
  return 'For the others, read the page.';
}

const pagesOf = (n: number): string => `${n} ${n === 1 ? 'page' : 'pages'}`;

const notMeasuredOn = (rule: RuleSummary | undefined): number => (rule ? rule.totalPages - rule.measuredPages : 0);

/** Which lists in a finding's details the audit itself kept only the start of, and what has the rest; null when it kept all */
function shortLists({ ruleId, details = {} }: Finding, about: string | undefined): string | null {
  const said = Object.entries(details).flatMap(([field, list]) => {
    if (!Array.isArray(list)) return [];
    // The rule counts its fragments, and lists some of the links that have them beside
    if (field === 'brokenLinks' && Array.isArray(details['brokenFragments'])) return [];
    const counted = field === 'brokenFragments' ? details['brokenCount'] : details[`${field.replace(/s$/, '')}Count`];
    const count = Math.max(countOfList(details, field, list.length), typeof counted === 'number' ? counted : 0);
    if (count <= list.length) return [];
    const scope = field === 'brokenLinks' && about && LINK_RULES[ruleId];
    return scope
      ? [`${list.length} of ${count} broken links. For all: get_links with url "${about}", direction "out", check "broken" and scope "${scope}".`]
      : [`${list.length} of ${count} in ${field}: the finding holds no more. ${restOf(ruleId, about)}`];
  });
  return said.length > 0 ? said.join(' ') : null;
}

/** One finding as it is sent; `whole` leaves its details as they are stored */
function row(f: Finding, about: string | undefined, rule: RuleSummary | undefined, whole: boolean, onePage: boolean) {
  const unmeasured = f.status === 'not-measured';
  const { details, cut } = shortened(f.details, about, whole);
  const failed = rule?.failedPages ?? 0;
  const warned = (rule?.affectedPages ?? 0) - failed;
  const notMeasured = notMeasuredOn(rule);
  const pages = f.pages.slice(0, 20);
  const all = unmeasured ? notMeasured : f.pageCount;
  const notKept = shortLists(f, about);
  // Advice on a problem nobody measured would read as one that was found
  const fix = unmeasured ? null : getFixSuggestion(f.ruleId, { ...f, ...(!onePage && { failedPages: failed, warnedPages: warned }) });
  const quoted = fix === null ? [] : quotedBySite(f.ruleId, fix);
  return {
    ruleId: f.ruleId,
    category: f.categoryId,
    status: f.status,
    message: f.message,
    pageCount: f.pageCount,
    pages,
    priority: Math.round(f.priority * 100) / 100,
    // Of the whole rule, on a page's finding too. A check nobody measured has none, which is not 0
    points: unmeasured || !rule ? null : roundPoints(rule.points ?? 0),
    advisory: f.advisory,
    ...(rule && { failedPages: failed, warnedPages: warned }),
    ...(notMeasured > 0 && { notMeasuredPages: notMeasured }),
    ...(pages.length < all && { pagesTruncated: true }),
    ...(fix !== null && { fix }),
    ...(quoted.length > 0 && { fixQuotes: quoted }),
    ...(about !== undefined && { detailsOf: about }),
    ...(details && { details }),
    ...(cut && { detailsCut: cut }),
    ...(notKept && { detailsNote: notKept }),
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
  withinList('pageOffset', pageOffset, total);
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

/** The findings of one page, from its own rows */
function onPage(db: AuditsDatabase, detail: AuditDetail, url: string, query: FindingsQuery) {
  const { auditId } = detail.audit;
  const rules = rulesOf(detail);
  const page = getPageFindings(db, detail, url, rules);
  if (!page) return null;
  const { found, findings: shown, hidden } = page;
  const count = (status: FindingStatus) => shown.filter((issue) => issue.status === status).length;
  const findings = shown.filter((issue) => (!query.ruleId || issue.ruleId === query.ruleId) && (!query.status || issue.status === query.status));

  const notices = [unfinished(detail), page.notice];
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
  const notice = [unfinished(detail), query.ruleId && findings.length === 0 && nothingFound(detail.audit.auditId, query.ruleId, rule)].filter(Boolean).join(' ');
  // Of the site, so with its whole list, on the first page of it
  const blockers = query.ruleId || query.cursor ? [] : crawlBlockers(detail.result);
  const wantsPages = query.pageLimit !== undefined || query.pageOffset !== undefined;
  return {
    findings,
    rules,
    // A stored finding speaks with the words of its worst page
    about: (f: Finding) => f.pages[0] ?? detail.result.url,
    extra: {
      ...(notice && { notice }),
      ...(blockers.length > 0 && { crawlBlockers: blockers }),
      ...(also.length > 0 && { alsoOnSomePages: also }),
      ...(wantsPages && rule && !isIgnoredByConfig(rule) && { rulePages: rulePages(db, detail, rule, query) }),
    },
  };
}

/** The findings in the dashboard's order, and those that are no fix for the score after them as they were */
function byPoints(findings: Finding[], rules: Map<string, RuleSummary>): Finding[] {
  const isFix = (f: Finding) => f.status !== 'not-measured' && !f.advisory;
  const ranked = ({ ruleId, priority, override }: Finding) => {
    const rule = rules.get(ruleId);
    return { ruleId, points: rule?.points ?? 0, priority: rule?.priority ?? priority, override: rule?.overridden?.priority ?? override };
  };
  return [...findings.filter(isFix).sort((a, b) => byFixOrder(ranked(a), ranked(b))), ...findings.filter((f) => !isFix(f))];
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
  const { rules, about, extra } = answer;
  const findings = query.sort === 'points' ? byPoints(answer.findings, rules) : answer.findings;
  const offset = cursorOffset(query.cursor);
  withinList('cursor', offset, findings.length);
  const size = query.limit ?? 50;
  const next = offset + size < findings.length ? String(offset + size) : null;
  const rows = findings.slice(offset, offset + size).map((f) => row(f, about(f), rules.get(f.ruleId), query.ruleId !== undefined, query.url !== undefined));
  return {
    total: findings.length,
    truncated: next !== null,
    ...(next !== null && { cursor: next }),
    // Said beside the count: 0 findings of an audit that read nothing is no clean site
    ...(detail.audit.status !== 'completed' && { auditStatus: detail.audit.status, pagesAudited: detail.audit.pagesAudited }),
    ...extra,
    ...(detail.result.scoreCap && { pointsNote: CAPPED_POINTS }),
    findings: rows,
    ...(rows.some((r) => r.pagesTruncated) && {
      pagesHint: 'pagesTruncated: pages has the first few of the pageCount pages (of notMeasuredPages for a not-measured finding). For all of them: get_findings with ruleId, status "not-measured" if that is the finding\'s, pageLimit, and no url.',
    }),
    ...(rows.some((r) => r.detailsCut) && { detailsHint: 'detailsCut names what was left out of details. For all of it: get_findings with the ruleId, and detailsOf as url.' }),
  };
}
