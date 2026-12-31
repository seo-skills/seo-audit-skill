/**
 * Everything one stored audit found on one page: `seomator report --url`.
 *
 * It has no score, because a page has none, and it cuts no finding: whoever
 * asks about one page works through all of it.
 */
import { randomBytes } from 'node:crypto';
import chalk from 'chalk';
import type { AuditDetail } from '../dashboard/contract.js';
import type { PageFindings } from '../dashboard/page-findings.js';
import type { PageDetailDto } from '../dashboard/pages.js';
import type { AuditOrigin } from '../types.js';
import type { Finding } from './findings.js';
import { getFixSuggestion } from './fix-suggestions.js';
import { imageAdvice, imageNames } from './image-names.js';
import { escapeXml, findingElements, oneLineOf, securityNotice, wrapUntrusted } from './llm-reporter.js';
import { codeSpan, escapeMarkdown, findingLines } from './markdown-reporter.js';
import { notMeasuredReason } from './not-measured.js';

export interface PageReportFinding {
  ruleId: string;
  ruleName: string;
  category: string;
  status: Finding['status'];
  /** Reported, never counted in the score */
  advisory: boolean;
  message: string;
  /** How to repair it; absent on a check that took no reading */
  fix?: string;
  /** Why it took no reading, and what to do for one */
  reason?: string;
  action?: string;
  /** Pages of the audit with a problem under this rule, of those it was measured on */
  pageCount: number;
  measuredPages: number;
  /** As they are stored, in full */
  details?: Record<string, unknown>;
}

export interface PageReport {
  audit: { auditId: string; url: string; startedAt: string; status: string };
  url: string;
  /** Null when the audit kept only the results of its checks for this page; `notice` says so */
  page: Pick<
    NonNullable<PageDetailDto['page']>,
    'state' | 'statusCode' | 'firstStatus' | 'redirects' | 'finalUrl' | 'error' | 'indexability' | 'indexabilityReason' | 'canonical' | 'title'
  > | null;
  /** `passed.unknown` are checks that passed on some pages and skipped others, without saying which */
  counts: { failed: number; warned: number; notMeasured: number; passed: PageDetailDto['passed']; hiddenByConfig: number };
  notice: string | null;
  findings: PageReportFinding[];
}

const actionFor = ({ status, reason }: Finding): string | undefined => (status === 'not-measured' ? notMeasuredReason(reason).action : undefined);

export function pageReport({ audit }: AuditDetail, { found, findings, hidden, notice }: PageFindings): PageReport {
  const count = (status: Finding['status']) => findings.filter((finding) => finding.status === status).length;
  const { page } = found;
  return {
    audit: { auditId: audit.auditId, url: audit.startUrl, startedAt: audit.startedAt, status: audit.status },
    url: found.url,
    page: page && {
      state: page.state,
      statusCode: page.statusCode,
      firstStatus: page.firstStatus,
      redirects: page.redirects,
      finalUrl: page.finalUrl,
      error: page.error,
      indexability: page.indexability,
      indexabilityReason: page.indexabilityReason,
      canonical: page.canonical,
      title: page.title,
    },
    counts: { failed: count('fail'), warned: count('warn'), notMeasured: count('not-measured'), passed: found.passed, hiddenByConfig: hidden },
    notice,
    findings: findings.map((finding) => {
      const action = actionFor(finding);
      return {
        ruleId: finding.ruleId,
        ruleName: finding.ruleName,
        category: finding.categoryId,
        status: finding.status,
        advisory: finding.advisory,
        message: finding.message,
        ...(finding.status !== 'not-measured' && { fix: imageAdvice(finding) ?? getFixSuggestion(finding.ruleId, finding) }),
        ...(finding.reason && { reason: finding.reason }),
        ...(action && { action }),
        pageCount: finding.pageCount,
        measuredPages: finding.measuredPages,
        ...(finding.details && { details: finding.details }),
      };
    }),
  };
}

/** For the end of a cut list: this page's JSON has it as it is stored, the whole audit's is far larger */
function originOfPage(origin: AuditOrigin | undefined): AuditOrigin | undefined {
  const page = origin?.commands?.page;
  return page ? { engineVersion: origin.engineVersion, auditId: origin.auditId!, commands: { findings: page } } : undefined;
}

const STATUS_WORDS: Array<[Finding['status'], string]> = [['fail', 'Failures'], ['warn', 'Warnings'], ['not-measured', 'Not measured']];

/** "HTTP 200", "HTTP 404 (after 2 redirects)", or what kept the crawl from an answer */
function answered(page: NonNullable<PageReport['page']>): string {
  const status = page.statusCode ? `HTTP ${page.statusCode}` : (page.error ?? 'no answer');
  return page.redirects > 0 ? `${status} after ${page.redirects} ${page.redirects === 1 ? 'redirect' : 'redirects'} (first HTTP ${page.firstStatus})` : status;
}

const indexabilityOf = ({ indexability, indexabilityReason }: NonNullable<PageReport['page']>): string =>
  indexability === null ? 'not known' : `${indexability}${indexabilityReason ? ` (${indexabilityReason})` : ''}`;

function countsLine({ failed, warned, notMeasured, passed, hiddenByConfig }: PageReport['counts']): string {
  const parts = [`${failed} failed`, `${warned} ${warned === 1 ? 'warning' : 'warnings'}`, `${notMeasured} not measured`];
  if (passed) parts.push(`${passed.count} passed${passed.unknown > 0 ? ` (${passed.unknown} more passed or did not apply)` : ''}`);
  if (hiddenByConfig > 0) parts.push(`${hiddenByConfig} hidden by config`);
  return parts.join(' · ');
}

export function renderPageMarkdown(report: PageReport, { findings }: PageFindings, origin?: AuditOrigin): string {
  const { audit, page } = report;
  const lines = [
    '# SEO Page Report',
    '',
    `**Page:** ${escapeMarkdown(report.url)}`,
    ...(page ? [`**Status:** ${escapeMarkdown(answered(page))}`, `**Indexability:** ${escapeMarkdown(indexabilityOf(page))}`] : []),
    ...(page?.title ? [`**Title:** ${escapeMarkdown(page.title)}`] : []),
    `**Audit:** ${codeSpan(audit.auditId)} (${escapeMarkdown(audit.status)}, ${audit.startedAt.slice(0, 10)})`,
    `**Checks:** ${countsLine(report.counts)}`,
    '',
    ...(report.notice ? [`> ${escapeMarkdown(report.notice)}`, ''] : []),
  ];
  for (const [status, heading] of STATUS_WORDS) {
    const some = findings.filter((finding) => finding.status === status);
    if (some.length === 0) continue;
    lines.push(`## ${heading} (${some.length})`, '');
    if (status === 'not-measured') {
      lines.push('These checks took no reading here, which is not a pass.', '');
      for (const finding of some) {
        const action = actionFor(finding);
        lines.push(`- ${codeSpan(finding.ruleId)}: ${escapeMarkdown(finding.message)}${action ? ` (${escapeMarkdown(action)})` : ''}`);
      }
      lines.push('');
      continue;
    }
    for (const finding of some) {
      lines.push(
        `### ${codeSpan(finding.ruleId)}`,
        '',
        `- **Message:** ${escapeMarkdown(finding.message)}${finding.advisory ? ' (advisory: not scored)' : ''}`,
        `- **On the site:** ${finding.pageCount} of ${finding.measuredPages} ${finding.measuredPages === 1 ? 'page' : 'pages'}`,
        ...findingLines(finding, originOfPage(origin)),
        ''
      );
    }
  }
  if (findings.length === 0) lines.push('No finding is stored for this page.', '');
  return lines.join('\n');
}

export function renderPageLlm(report: PageReport, { findings }: PageFindings, origin?: AuditOrigin): string {
  const nonce = randomBytes(16).toString('hex');
  const { audit, page, counts } = report;
  const style = { nonce, nl: '\n', indent: '' };
  const attributes = (values: Record<string, string | number | null | undefined>): string =>
    Object.entries(values)
      .map(([name, value]) => (value === null || value === undefined ? '' : ` ${name}="${escapeXml(String(value))}"`))
      .join('');
  const lines = [
    `<seo-page${attributes({ url: report.url, audit: audit.auditId, date: audit.startedAt.slice(0, 10), 'audit-status': audit.status, nonce })}>`,
    securityNotice(nonce),
    ...(page
      ? [`<page${attributes({ state: page.state, status: page.statusCode, 'first-status': page.redirects > 0 ? page.firstStatus : null, redirects: page.redirects || null, 'final-url': page.finalUrl === report.url ? null : page.finalUrl, indexability: page.indexability ?? 'not known', why: page.indexabilityReason })}/>`]
      : []),
    ...(page?.title ? [`<title>${wrapUntrusted(oneLineOf(page.title, '\n'), nonce)}</title>`] : []),
    `<summary${attributes({ failures: counts.failed, warnings: counts.warned, notMeasured: counts.notMeasured, passed: counts.passed?.count, passedOrSkipped: counts.passed?.unknown || null, hiddenByConfig: counts.hiddenByConfig || null })}/>`,
    ...(report.notice ? [`<notice>${wrapUntrusted(report.notice, nonce)}</notice>`] : []),
    ...(originOfPage(origin) ? [`<command for="${escapeXml('The same with every detail as it is stored; put this page\'s url, in quotes, for PAGE_URL')}">${escapeXml(origin!.commands!.page!)}</command>`] : []),
  ];
  const problems = findings.filter(({ status }) => status !== 'not-measured');
  const unmeasured = findings.filter(({ status }) => status === 'not-measured');
  lines.push(`<issues count="${problems.length}">`);
  for (const finding of problems) {
    lines.push(
      `<issue${attributes({ severity: finding.status === 'fail' ? 'critical' : 'warning', rule: finding.ruleId, cat: finding.categoryId, 'site-pages': finding.pageCount, of: finding.measuredPages })}${finding.advisory ? ' advisory="true"' : ''}>`,
      `<msg>${wrapUntrusted(oneLineOf(finding.message, '\n'), nonce)}</msg>`,
      ...findingElements(finding, originOfPage(origin), style).map((line) => line.trimEnd()),
      '</issue>'
    );
  }
  lines.push('</issues>');
  if (unmeasured.length > 0) {
    lines.push(`<not-measured count="${unmeasured.length}" note="No reading was taken here, which is not a pass">`);
    for (const finding of unmeasured) lines.push(`<check${attributes({ rule: finding.ruleId, reason: finding.reason, action: actionFor(finding) })}>${wrapUntrusted(oneLineOf(finding.message, '\n'), nonce)}</check>`);
    lines.push('</not-measured>');
  }
  return [...lines, '</seo-page>'].join('\n');
}

/** Site text must not reach the terminal's control sequences */
const plain = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');

export function renderPageTerminal(report: PageReport, { findings }: PageFindings): string {
  const { audit, page } = report;
  const lines = [
    chalk.bold(plain(report.url)),
    ...(page ? [`${plain(answered(page))} · ${plain(indexabilityOf(page))}`] : []),
    ...(page?.title ? [plain(page.title)] : []),
    chalk.dim(`Audit ${audit.auditId}, ${audit.status}`),
    countsLine(report.counts),
    ...(report.notice ? [chalk.yellow(plain(report.notice))] : []),
  ];
  const mark: Record<string, string> = { fail: chalk.red('✗'), warn: chalk.yellow('!'), 'not-measured': chalk.dim('–') };
  for (const [status, heading] of STATUS_WORDS) {
    const some = findings.filter((finding) => finding.status === status);
    if (some.length === 0) continue;
    lines.push('', chalk.bold(`${heading} (${some.length})`));
    for (const finding of some) {
      lines.push(`  ${mark[status]} ${finding.ruleId}: ${plain(finding.message)}${finding.advisory ? chalk.dim(' [advisory: not scored]') : ''}`);
      const names = imageNames(finding, true);
      lines.push(...names.map((name) => `      ${plain(name)}`));
      const todo = status === 'not-measured' ? actionFor(finding) : `Fix: ${imageAdvice(finding) ?? getFixSuggestion(finding.ruleId, finding)}`;
      if (todo) lines.push(chalk.dim(`      ${plain(todo)}`));
    }
  }
  if (findings.length === 0) lines.push('', 'No finding is stored for this page.');
  return lines.join('\n');
}
