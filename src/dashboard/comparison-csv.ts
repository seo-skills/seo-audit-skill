/**
 * A comparison as CSV: every check whose issue came, went or changed, and every
 * page that changed. The same rows as the compare screen, all of them.
 */
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { CHANGE_KINDS, ISSUE_CHANGES, issueCarried, issueMoved, type IssueChange, type PageChange, type PageChangeQuery } from '../storage/audits-db/crawl-diff-model.js';
import { CSV_BOM, csvRecord, type CsvDelimiter, type CsvDelimiterName } from '../shared/csv.js';
import { compareChangedPages, compareChanges, type ComparedPair } from './comparison.js';

/** Which of the two a client asks for */
export type ComparisonCsvKind = 'issues' | 'pages';
export const isComparisonCsvKind = (value: string): value is ComparisonCsvKind => value === 'issues' || value === 'pages';

/** Pages described at once: enough to be quick, few enough not to hold the server */
const BATCH = 500;

type Cell = string | number | boolean | null;

const ISSUE_COLUMNS = [
  'Check', 'Rule id', 'Category', 'Advisory', 'Pages before', 'Pages after', 'Appeared', 'On new pages', 'On URLs that now redirect or answer an error', 'Resolved',
  'Gone from URLs that now redirect or answer an error', 'On pages not crawled this time', 'Not measured this time', 'Not measured before', 'Now fails', 'Now only warns', 'Why not measured', 'On error pages or redirects before', 'About the site',
  'Pages with other broken addresses', 'Addresses broken now', 'Addresses no longer broken', 'Pages where the addresses are not known',
  'More broken now, not stored which (at least)', 'More no longer broken, not stored which (at least)',
  'Appeared, HTML the same', 'Resolved, HTML the same', 'Severity changed, HTML the same', 'Moved, HTML not compared',
  'No longer checked (the address shows no page now)',
];

const PAGE_COLUMNS = [
  'URL', 'Status before', 'Status after', 'Kinds of change', 'What changed', 'Issues appeared', 'Issues resolved', 'Checks that appeared', 'Checks that resolved', 'Findings about the site that changed',
  'Addresses broken now', 'Addresses no longer broken', 'More broken now, not stored which (at least)', 'More no longer broken, not stored which (at least)',
  'Differs though the HTML is the same',
];

const ISSUE_LABELS = new Map(ISSUE_CHANGES.map(({ change, label }) => [change, label]));
const KIND_LABELS = new Map(CHANGE_KINDS.map(({ kind, label }) => [kind, label]));

function pageCells(page: PageChange): Cell[] {
  const of = (change: IssueChange) => page.issues.filter((issue) => !issue.site && issue.change === change).map(({ ruleId }) => ruleId);
  const appeared = of('appeared');
  const resolved = of('resolved');
  const addresses = (side: 'added' | 'gone') => page.issues.flatMap((issue) => issue.addresses?.[side] ?? []).join(' ');
  const unnamed = (side: 'addedUnnamed' | 'goneUnnamed') => page.issues.reduce((sum, issue) => sum + (issue.addresses?.[side] ?? 0), 0);
  const changes = [
    ...page.facts.map((fact) => `${fact.label}: ${fact.before ?? 'none'} → ${fact.after ?? 'none'}`),
    ...page.metrics.map((metric) => `${metric.label}: ${metric.before ?? 'not measured'} → ${metric.after ?? 'not measured'}`),
  ];
  return [
    page.url, page.statusBefore, page.statusAfter, page.kinds.map((kind) => KIND_LABELS.get(kind) ?? kind).join(', '), changes.join('; '),
    appeared.length, resolved.length, appeared.join(', '), resolved.join(', '),
    page.issues.filter((issue) => issue.site).map(({ ruleId, change }) => `${ruleId}: ${ISSUE_LABELS.get(change)}`).join(', '),
    addresses('added'), addresses('gone'), unnamed('addedUnnamed'), unnamed('goneUnnamed'),
    [...page.facts, ...page.metrics].filter(({ sameHtml }) => sameHtml).map(({ label }) => label).concat(page.issues.filter(({ sameHtml }) => sameHtml).map(({ ruleId }) => ruleId)).join(', ') || (page.sameHtml ? 'Main content' : ''),
  ];
}

/** The rows of one kind, a piece at a time; the first piece reads the comparison */
export function* comparisonCsv(
  db: AuditsDatabase,
  { current, previous }: ComparedPair,
  kind: ComparisonCsvKind,
  query: PageChangeQuery = {},
  delimiter: CsvDelimiter = ','
): Generator<string> {
  if (kind === 'issues') {
    const issues = compareChanges(db, current.auditId, previous.auditId)?.issues ?? [];
    yield CSV_BOM + csvRecord(ISSUE_COLUMNS, delimiter);
    yield issues
      .filter((rule) => issueMoved(rule) || issueCarried(rule))
      .map((rule) =>
        csvRecord(
          [
            rule.ruleName, rule.ruleId, rule.categoryId, rule.advisory, rule.before, rule.after, rule.appeared, rule.onNewPages, rule.onBrokenPages, rule.resolved,
            rule.onGonePages, rule.onUnseenPages, rule.notMeasuredNow, rule.newlyMeasured, rule.worse, rule.lighter, rule.whyNotMeasured, rule.onErrorPages, rule.site === true,
            ...(rule.addresses ? [rule.addresses.pages, rule.addresses.added, rule.addresses.gone, rule.addresses.pagesUnknown, rule.addresses.addedUnnamed ?? 0, rule.addresses.goneUnnamed ?? 0] : [null, null, null, null, null, null]),
            ...(rule.sameHtml ? [rule.sameHtml.appeared, rule.sameHtml.resolved, rule.sameHtml.severity, rule.sameHtml.unknown] : [null, null, null, null]),
            rule.noPageNow,
          ],
          delimiter
        )
      )
      .join('');
    return;
  }
  yield CSV_BOM + csvRecord(PAGE_COLUMNS, delimiter);
  for (let offset = 0; ; offset += BATCH) {
    const found = compareChangedPages(db, current.auditId, previous.auditId, { ...query, limit: BATCH, offset });
    // A file that silently lacks rows is worse than none
    if (!found) throw new Error('An audit was deleted while the comparison was being exported.');
    if (found.pages.length > 0) yield found.pages.map((page) => csvRecord(pageCells(page), delimiter)).join('');
    if (offset + BATCH >= found.total) return;
  }
}

export const comparisonFileName = ({ current, previous }: ComparedPair, kind: ComparisonCsvKind, delimiter?: CsvDelimiterName): string =>
  `${current.domain.replace(/[^a-z0-9.-]/gi, '-')}-${kind === 'issues' ? 'issue-changes' : 'changed-pages'}-${previous.auditId}-${current.auditId}.${delimiter === 'tab' ? 'tsv' : 'csv'}`;
