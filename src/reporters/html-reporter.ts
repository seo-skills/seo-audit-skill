import { type StoredAuditResult, hasScore, type AuditResult } from '../types.js';
import { scoreToVerdict } from '../scoring/verdict.js';
import { overridePriorityFactor } from '../rules/overrides.js';
import { getCategoryById } from '../categories/index.js';
import { getFixSuggestion } from './fix-suggestions.js';
import { NAMED_IMAGES } from './image-names.js';
import { pointsByRule } from '../rules/points.js';
import { splitNote } from './findings.js';
import { SITE_WIDE_LABEL, siteWideKind } from './site-wide.js';
import { nextGradeLine, splitFix, formatPoints } from './fix-brief.js';
import { coverageLine } from './coverage-line.js';
import { PARTIAL_SCORE, interruptedLine, waitingPages } from './interrupted.js';
import {
  renderNoPages,
  renderPageSnapshot,
  renderReadMore,
  sourceLine,
  queueIntroHtml,
  renderBrokenExternal,
  renderLinkScores,
  renderCustomChecks,
  renderCrawlBlockers,
  renderDidNotRun,
  renderWaiting,
  renderNotMeasured,
} from './html-report/sections.js';
import { WAITING, notMeasuredReason } from './not-measured.js';
import {
  shortUrlsOf,
  getScoreColor,
  escapeHtml,
  number,
  encodePages,
  statusHtml,
  MAX_LISTED_PAGES,
  STATUS_ICONS,
} from './html-report/format.js';
import {
  buildRuleMetadataCache,
  aggregateIssuesByRule,
  extractUrlFromDetails,
  type AggregatedIssue,
  scoredRuleCounts,
  fixQueue,
} from './html-report/issues.js';
import { renderPointsStrip } from './html-report/points-strip.js';
import { getIcon, SEOMATOR_FAVICON, SEOMATOR_TOOL_URL, SEOMATOR_WORDMARK } from './html-report/brand.js';
import { generateStyles } from './html-report/styles.js';
import { generateScript } from './html-report/script.js';
import { advisoryPart } from '../scoring/rule-tally.js';
import { hasCategoryScore } from '../scoring/category-score.js';

/** What lifts a cap, where it has words of its own for it */
const capFix = ({ fix }: { fix?: string }): string => (fix ? ` <strong>How to fix:</strong> ${escapeHtml(fix)}` : '');

/** That a failure or warning is one problem for the whole site, or on every page checked */
function everywhereNote(issue: AggregatedIssue, before = ''): string {
  if (issue.status !== 'fail' && issue.status !== 'warn') return '';
  const kind = siteWideKind({ ruleId: issue.ruleId, affectedPages: issue.pageCount, measuredPages: issue.measuredPages ?? 0 });
  return kind ? `${before}${SITE_WIDE_LABEL[kind]}` : '';
}

export function renderHtmlReport(result: StoredAuditResult): string {
  if (!hasScore(result)) return renderNoPages(result);
  const getShortUrl = shortUrlsOf(result);
  const scoreColor = getScoreColor(result.overallScore);
  const scoreLabel = scoreToVerdict(result.overallScore).label;
  const timestamp = new Date(result.timestamp).toLocaleString();
  const isPassing = result.overallScore >= 70;

  // Build rule metadata cache for efficient lookups
  const ruleMetadataCache = buildRuleMetadataCache(result.categoryResults);

  // Build aggregated issues by rule
  const aggregatedByCategory = aggregateIssuesByRule(result, ruleMetadataCache);

  // Collect all unique URLs
  const allUrls = new Set<string>();
  for (const categoryResult of result.categoryResults) {
    for (const ruleResult of categoryResult.results) {
      const url = extractUrlFromDetails(ruleResult.details);
      if (url) allUrls.add(url);
    }
  }

  // Flatten all aggregated issues for counting (these are unique rule+status combinations)
  const allAggregatedIssues: AggregatedIssue[] = [];
  for (const issues of aggregatedByCategory.values()) {
    allAggregatedIssues.push(...issues);
  }

  const failures = allAggregatedIssues.filter(i => i.status === 'fail');
  const warnings = allAggregatedIssues.filter(i => i.status === 'warn');
  const passes = allAggregatedIssues.filter(i => i.status === 'pass');
  const notMeasured = allAggregatedIssues.filter(i => i.status === 'notmeasured');
  const totalChecks = allAggregatedIssues.length;
  // The cards above are one per rule and status, advisory rules included. These
  // are the audit's own counts: one per rule, at its worst, scored rules only.
  const ruleCounts = scoredRuleCounts(result);
  // Said on the tabs, whose counts would else not agree with those numbers
  const advisoryNote = (issues: AggregatedIssue[]): string => {
    const part = advisoryPart(issues);
    return part && ` <span class="filter-tab-advisory">(${part})</span>`;
  };
  // Prefer the audit's own page list. Scraping URLs back out of rule details
  // only ever recovers pages that some rule happened to name, so a page with no
  // attributable finding disappeared: an eight-page crawl listed seven.
  const coverage = result.coverage;
  const uniqueUrls = coverage ? [...coverage.pages] : Array.from(allUrls).sort();
  // How much of the site the score covers, in the other reports' one sentence
  const coverageNote = coverageLine(result);
  // A crawl that did not reach its end neither passed nor failed
  const interrupted = interruptedLine(result);

  // Built once and shared by both emission sites below.
  const pageIndexOf = new Map(uniqueUrls.map((url, index) => [url, index]));

  // A per-page filter is only honest when every rule result carries its own
  // page. Aggregated results keep one row per rule with a capped sample of
  // pages, so filtering by page would hide most of what it claims to show.
  const canFilterByPage = coverage ? coverage.detail === 'per-page' : true;

  // Drives every per-rule page link. Read from the URLs the rules actually
  // reported rather than from `crawledPages`, so a crawl that resolved to one
  // page is treated as the single-page report it is.
  const isMultiPageReport = uniqueUrls.length > 1;

  // What each fix returns, in score points, from the same weights that make
  // the score (`rules/points.ts`), for a live or a stored result alike.
  const issuePoints = pointsByRule(result.categoryResults);
  const pointsOf = (issue: AggregatedIssue) => issuePoints.get(issue.ruleId) ?? 0;
  const missingPoints = [...issuePoints.values()].reduce((sum, value) => sum + value, 0);

  // One queue ranked by the score points each fix returns, failures and
  // warnings together (DESIGN.md, R2): a heavy, widespread warning can come
  // before a narrow failure, and the status shape still says which is which.
  // Overrides scale only the sort key; the printed points remain exact.
  const byPoints = (a: AggregatedIssue, b: AggregatedIssue) =>
    pointsOf(b) * overridePriorityFactor(b.override) - pointsOf(a) * overridePriorityFactor(a.override) ||
    b.priority - a.priority ||
    b.pageCount - a.pageCount ||
    a.ruleId.localeCompare(b.ruleId);

  // The table and the category sections below rendered the same 46 findings
  // twice — 3,191px of rows and 12,217px of cards, 90% of a 17,199px page. The
  // table is a ranked index now: what to fix first, linking down to the detail.
  const rankedIssues = fixQueue([...failures, ...warnings]).sort(byPoints);

  // The score as the app draws it: the exact value on a meter, and what the
  // next grade costs in the queue's own terms (`fix-brief.ts`).
  const exactScore = result.scoreCap ? result.overallScore : 100 - missingPoints;
  const queueForGrade = rankedIssues.map((issue) => ({ points: pointsOf(issue) }));
  const scoreMeter = `<div class="score-meter" role="img" aria-label="Score ${result.overallScore} of 100">
            <div class="score-meter-track"><span class="score-meter-fill" style="width: ${Math.max(0, Math.min(100, exactScore)).toFixed(2)}%; background: ${scoreColor}"></span>${[50, 70, 80, 90].map((t) => `<span class="score-meter-tick" style="left: ${t}%"></span>`).join('')}</div>
            <div class="score-meter-scale" aria-hidden="true">${[50, 70, 80, 90].map((t) => `<span style="left: ${t}%; transform: translateX(-50%)">${t}</span>`).join('')}</div>
          </div>
          ${result.scoreCap ? '' : `<p class="score-next">${escapeHtml(nextGradeLine(exactScore, queueForGrade))}</p>`}`;

  const TOP_ISSUES = 10;
  const linked = new Set<string>();
  const issueRows = rankedIssues.map((issue) => {
      const pageBits = encodePages(issue.pages.map(p => p.url), pageIndexOf, uniqueUrls.length);
      const pageDisplay = issue.pages.length === 0
        ? '-'
        : issue.pageCount === 1
          ? `<span class="issue-row-url" title="${escapeHtml(issue.pages[0].url)}">${escapeHtml(getShortUrl(issue.pages[0].url))}</span>`
          : `<span class="issue-row-url">${number(issue.pageCount)} pages${everywhereNote(issue, ', ')}</span>`;

      return `
      <tr class="issue-row" data-rule-id="${escapeHtml(issue.ruleId)}" data-status="${issue.status}" data-pages="${pageBits}">
        <td>
          <div class="issue-row-name">
            <div>
              <div class="issue-row-text"><a href="#rule-${escapeHtml(issue.ruleId)}">${escapeHtml(splitFix((issue.kindFix || getFixSuggestion(issue.ruleId))).headline)}</a></div>
              <div class="issue-row-category">${escapeHtml(issue.ruleName)} · ${escapeHtml(issue.categoryName)}</div>
            </div>
          </div>
        </td>
        ${isMultiPageReport ? `<td>${pageDisplay}</td>` : ''}
        <td>${statusHtml(issue.status)}</td>
        <td class="fb-num">${formatPoints(pointsOf(issue))}</td>
      </tr>
    `;
  });
  const fixTable = (rows: string[]) => `<table class="issues-table fix-table">
          <thead>
            <tr>
              <th>Fix</th>
              ${isMultiPageReport ? '<th>Page</th>' : ''}
              <th>Status</th>
              <th class="fb-num">Points</th>
            </tr>
          </thead>
          <tbody>
            ${rows.join('')}
          </tbody>
        </table>`;

  // Generate URL filter options
  const urlFilterOptions = uniqueUrls.length > 1 && canFilterByPage
    ? `<option value="all">All pages (${number(uniqueUrls.length)})</option>
       ${uniqueUrls.map(url => `<option value="${escapeHtml(url)}">${escapeHtml(getShortUrl(url))}</option>`).join('')}`
    : '';

  // When the results are aggregated the pages are still worth showing — every
  // rule below reports how many of them it affected — but they cannot be
  // filtered on, so they are presented as the list they are.
  const pagesCovered = uniqueUrls.length > 1 && !canFilterByPage
    ? `<details class="pages-covered">
         <summary>${number(uniqueUrls.length)} pages audited</summary>
         <ul>
           ${uniqueUrls.map(url => `<li><a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(getShortUrl(url))}</a></li>`).join('')}
         </ul>
       </details>`
    : '';

  // Helper function to generate pages list HTML
  // `total` is more than `pages` holds when a stored audit kept a sample.
  const generatePagesListHtml = (pages: Array<{ url: string; details: Record<string, unknown> }>, total: number, split?: AggregatedIssue['split']): string => {
    if (pages.length === 0) return '';

    // A per-rule page link answers "which of the crawled pages is this about".
    // With one page in the whole report there is nothing to disambiguate, and
    // the link repeats on every card — hundreds of identical chips that are the
    // only coloured element on each one. The page is named once in the header
    // instead.
    if (!isMultiPageReport) return '';

    // For single page, show inline
    if (total === 1) {
      return `
        <div class="pages-inline">
          <a href="${escapeHtml(pages[0].url)}" target="_blank" rel="noopener">${escapeHtml(getShortUrl(pages[0].url))}</a>
        </div>
      `;
    }

    // For 2-3 pages, show inline
    if (total <= 3 && pages.length === total) {
      return `
        <div class="pages-inline">
          ${pages.map(p => `<a href="${escapeHtml(p.url)}" target="_blank" rel="noopener">${escapeHtml(getShortUrl(p.url))}</a>`).join('')}
        </div>
      `;
    }

    // For 4+ pages, use collapsible list.
    //
    // Capped, because `<details>` hides these visually and puts every one of
    // them in the DOM regardless. On a 1,000-page crawl that meant 340 rules x
    // 1,000 anchors: 340,004 links and 48MB of a 69MB file, for a list nobody
    // reads past the first few. The count is the useful part; the URLs are a
    // sample of where to look.
    const shown = pages.slice(0, MAX_LISTED_PAGES);
    const rest = total - shown.length;
    return `
      <details class="pages-toggle">
        <summary>${number(total)} pages affected${splitNote(split)}</summary>
        <div class="pages-list">
          ${shown.map(p => `<a href="${escapeHtml(p.url)}" target="_blank" rel="noopener">${escapeHtml(getShortUrl(p.url))}</a>`).join('')}
          ${rest > 0 ? `<span class="pages-more">and ${number(rest)} more</span>` : ''}
        </div>
      </details>
    `;
  };

  // Generate category sections using aggregated issues
  const categorySectionsHtml = result.categoryResults.map(cat => {
    const category = getCategoryById(cat.categoryId);
    const categoryName = category?.name ?? cat.categoryId;
    const scored = hasCategoryScore(cat);
    const categoryColor = getScoreColor(scored ? cat.score : null);

    // Get aggregated issues for this category
    const aggregatedIssues = aggregatedByCategory.get(cat.categoryId) || [];

    // What the reader came for goes first, ranked; what passed or was never
    // measured is kept but folded away. Rendering all 332 rules expanded is
    // what made this report 54,000 pixels tall, and the 278 that passed are
    // the part nobody scrolls to.
    // `[rules.override]` priority = "ignore" takes a finding out of the
    // ranked list, but never out of the report: it sits in its own fold.
    const ignoredByConfig = (i: AggregatedIssue) =>
      i.override === 'ignore' && i.status !== 'pass';
    const actionable = aggregatedIssues
      .filter(i => (i.status === 'fail' || i.status === 'warn') && !ignoredByConfig(i))
      .sort(byPoints);
    const quiet = aggregatedIssues.filter(
      i => (i.status === 'pass' || i.status === 'notmeasured') && !ignoredByConfig(i)
    );
    const ignored = aggregatedIssues.filter(ignoredByConfig);

    const renderIssue = (issue: AggregatedIssue) => {
      const fix = issue.advice ?? getFixSuggestion(issue.ruleId);
      const names = [...(issue.images ?? [])];
      const imagesHtml = names.length > 0
        ? `<div class="rule-description">Images:<br>${names.slice(0, NAMED_IMAGES).map(escapeHtml).join('<br>')}${names.length > NAMED_IMAGES ? `<br>... +${number(names.length - NAMED_IMAGES)} more` : ''}</div>`
        : '';
      const statusIcon = STATUS_ICONS[issue.status];
      const pageBits = encodePages(issue.pages.map(p => p.url), pageIndexOf, uniqueUrls.length);

      // Generate pages list HTML (collapsible for 4+ pages)
      const pagesHtml = generatePagesListHtml(issue.pages, issue.pageCount, issue.split);

      // The rule's generic description ("checks that the page has a title")
      // sat under the finding's own message ("title is 51 characters"): noise
      // while scanning, and it was on every one of the cards that make up most
      // of the page. For a finding with advice it moves inside that advice,
      // where the reader has stopped scanning and started reading. For a check
      // that passed there is no advice to hold it, and it is the only context
      // the card has — so it stays where it was, one line under the result.
      const description =
        issue.ruleDescription && issue.ruleDescription !== issue.message
          ? issue.ruleDescription
          : '';
      const descriptionHtml = description
        ? `<div class="rule-description">${escapeHtml(description)}</div>`
        : '';

      // Fix advice belongs to results that found something wrong. Offering it
      // for a check that took no reading told readers to optimise a metric
      // nobody had measured.
      const fixHtml = issue.status === 'fail' || issue.status === 'warn'
        ? `<details class="rule-fix">
            <summary class="rule-fix-header">
              ${getIcon('lightbulb')}
              <span>How to fix</span>
            </summary>
            ${descriptionHtml}
            <div class="rule-fix-text">${escapeHtml(fix)}</div>
          </details>`
        : '';

      const advisory = issue.advisory && (issue.status === 'fail' || issue.status === 'warn');
      const card = `
        <div class="rule-card"${linked.has(issue.ruleId) ? '' : ` id="rule-${escapeHtml(issue.ruleId)}"`} data-status="${issue.status}" data-rule-id="${escapeHtml(issue.ruleId)}" data-pages="${pageBits}"${advisory ? ' data-advisory="true"' : ''}>
          <div class="rule-header">
            <div class="rule-status-icon ${issue.status}">${statusIcon}</div>
            <div class="rule-content">
              <div class="rule-title-row">
                <span class="rule-title">${escapeHtml(issue.ruleName)}</span>
                <span class="rule-id">${escapeHtml(issue.ruleId)}</span>
              </div>
              ${issue.status === 'notmeasured' ? `<div class="rule-notmeasured-tag">Not measured${waitingPages(result, issue.ruleId) ? `: ${WAITING.label}; ${waitingPages(result, issue.ruleId)} yet` : issue.reasons ? `: ${escapeHtml([...new Set([...issue.reasons].map((r) => notMeasuredReason(r).label))].join(', '))}` : ''}</div>` : ''}
              ${advisory ? '<div class="rule-notmeasured-tag">Advisory: reported, not scored</div>' : ''}
              <div class="rule-message">${escapeHtml(issue.message)}${issue.ofFirstPage ? ' (first page; others may differ)' : ''}</div>
              ${everywhereNote(issue) ? `<div class="rule-description">${everywhereNote(issue)}</div>` : ''}
              ${fixHtml ? '' : descriptionHtml}
              ${imagesHtml}
              ${pagesHtml}
              ${fixHtml}
            </div>
          </div>
        </div>
      `;
      // A rule can fail on some pages and warn on others: the fix leads to its first card
      linked.add(issue.ruleId);
      return card;
    };

    const actionableHtml = actionable.map(renderIssue).join('');

    // `<details>` rather than a class toggle, so the fold works with no
    // JavaScript and the browser handles find-in-page inside it.
    const quietHtml = quiet.length
      ? `<details class="quiet-rules">
           <summary>${quiet.length} ${quiet.length === 1 ? 'check that needs' : 'checks that need'} no action</summary>
           <div class="quiet-rules-body">${quiet.map(renderIssue).join('')}</div>
         </details>`
      : '';

    const ignoredHtml = ignored.length
      ? `<details class="quiet-rules">
           <summary>Ignored by config (${ignored.length})</summary>
           <div class="quiet-rules-body">${ignored.map(renderIssue).join('')}</div>
         </details>`
      : '';

    const rulesHtml = actionableHtml + quietHtml + ignoredHtml;

    return `
      <details class="category-section" id="category-${cat.categoryId}">
        <summary class="category-header">
          <span class="category-title">
            <span class="category-name">${escapeHtml(categoryName)}</span>
            <span class="category-score" style="color: ${categoryColor}">${scored ? `${cat.score}/100` : 'Not measured'}</span>
          </span>
          <span class="category-stats">
            <span class="category-stat">${number(cat.passCount)} passed</span>
            <span class="category-stat${cat.warnCount > 0 ? ' warn' : ''}">${number(cat.warnCount)} ${cat.warnCount === 1 ? 'warning' : 'warnings'}</span>
            <span class="category-stat${cat.failCount > 0 ? ' fail' : ''}">${number(cat.failCount)} failed</span>
            ${
              (cat.notMeasuredCount ?? 0) > 0
                ? `<span class="category-stat not-measured">${number(cat.notMeasuredCount ?? 0)} not measured</span>`
                : ''
            }
          </span>
        </summary>
        <div class="category-rules">
          ${rulesHtml}
        </div>
      </details>
    `;
  }).join('');

  const pointsStrip = renderPointsStrip(result.categoryResults, issuePoints);
  const snapshot = renderPageSnapshot(result.page, result.url);
  const blockers = renderCrawlBlockers(result);
  const sections = [renderNotMeasured(result), renderDidNotRun(result), renderWaiting(result), renderBrokenExternal(result), renderLinkScores(result), renderCustomChecks(result), renderReadMore(result)].filter(Boolean);
  const contents: Array<[id: string, label: string, count?: number]> = [
    ['score', 'Score'],
    ...(pointsStrip ? [['points', 'Where the points went'] as [string, string]] : []),
    ...(blockers ? [['crawl-blockers', 'Blockers'] as [string, string]] : []),
    ...(failures.length + warnings.length > 0 ? [['fixes', 'Fixes', rankedIssues.length] as [string, string, number]] : []),
    ...(snapshot ? [['page', 'The page'] as [string, string]] : []),
    ['all-checks', 'All checks', ruleCounts.total],
    ...sections.flatMap((html) => [...html.matchAll(/<details class="closed-row" id="([^"]+)" data-short="([^"]+)"/g)].map((match) => [match[1]!, match[2]!] as [string, string])),
  ];

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>SEO Audit Report - ${escapeHtml(result.url)}</title>
  <link rel="icon" type="image/svg+xml" href="${SEOMATOR_FAVICON}">
  <style>${generateStyles()}</style>
</head>
<body>
  <!-- Fixed Header -->
  <header class="header">
    <a class="header-brand" href="${SEOMATOR_TOOL_URL}" target="_blank" rel="noopener">
      <span class="header-logo">${SEOMATOR_WORDMARK}</span>
      <span class="header-brand-divider"></span>
      <span class="header-brand-product">SEO Audit</span>
      <span class="header-brand-tag">Open Source</span>
    </a>
    <div class="header-url">
      <a href="${escapeHtml(result.url)}" target="_blank" rel="noopener">${escapeHtml(result.url)}</a>
    </div>
    <div class="header-meta">
      <div class="header-meta-item">
        ${getIcon('pages')}
        <span>${
          isMultiPageReport
            ? `${number(uniqueUrls.length)} pages`
            : escapeHtml(getShortUrl(result.url))
        }</span>
      </div>
      <div class="header-meta-item">
        <span>${timestamp}</span>
      </div>
      <button class="theme-toggle" title="Toggle dark mode">
        <span class="icon-moon">${getIcon('moon')}</span>
        <span class="icon-sun">${getIcon('sun')}</span>
      </button>
    </div>
  </header>

  <!-- Main Content -->
  <main class="main">
    <div class="content">
      <!-- Contents: the parts this report has, in their order -->
      <nav aria-label="Contents">
        <ul class="link-row contents">
          ${contents.map(([id, label, count]) => `<li><a href="#${id}">${label}${count === undefined ? '' : ` <span class="link-row-count">${number(count)}</span>`}</a></li>`).join('\n          ')}
        </ul>
      </nav>

      <!-- Score Overview -->
      <div class="score-overview" id="score">
        <div class="score-figure">
          <div class="fb-label">Score</div>
          <div><span class="score-value" style="color: ${scoreColor}">${result.overallScore}</span><span class="score-of">/100</span></div>
          <div class="score-verdict">${scoreLabel}${interrupted ? ' · partial' : ''}</div>
          ${scoreMeter}
        </div>
        <div class="score-details">
          ${interrupted
            ? `<div class="score-status warn">${escapeHtml(interrupted)}</div>
          <p class="score-coverage">${PARTIAL_SCORE}${result.interrupted!.skippedRules.length > 0 ? ' <a href="#did-not-run">The checks that did not run</a>' : ''}</p>`
            : `<div class="score-status ${isPassing ? 'pass' : 'fail'}">
            ${isPassing ? '✓ Audit Passed' : '✕ Audit Failed'} (threshold: 70)
          </div>`}
          ${result.scoreCap ? `<div class="score-cap">
            Capped from ${result.scoreCap.uncappedScore}, the category average:
            <ul>${result.scoreCap.caps.map((cap) => `<li>${escapeHtml(cap.reason)}${capFix(cap)}</li>`).join('')}</ul>
          </div>` : ''}
          ${result.waivedCaps ? `<div class="score-cap">
            Waived for staging, would cap the score in production:
            <ul>${result.waivedCaps.map((cap) => `<li>${escapeHtml(cap.reason)} (cap ${cap.ceiling})${capFix(cap)}</li>`).join('')}</ul>
          </div>` : ''}
          <dl class="score-facts">
            <dt>Missing</dt><dd>${missingPoints.toFixed(1)} pts</dd>
            <dt>Failing rules</dt><dd>${ruleCounts.fail}</dd>
            <dt>Warning rules</dt><dd>${ruleCounts.warn}</dd>
            <dt>Passing rules</dt><dd>${ruleCounts.pass}</dd>
            ${ruleCounts.notMeasured > 0 ? `<dt>Not measured</dt><dd>${ruleCounts.notMeasured}</dd>` : ''}
            ${ruleCounts.advisory > 0 ? `<dt>Advisory, not scored</dt><dd>${ruleCounts.advisory}</dd>` : ''}
            <dt>Total</dt><dd>${ruleCounts.total}</dd>
          </dl>
          ${coverageNote ? `<p class="score-coverage">${escapeHtml(coverageNote)}</p>` : ''}
          ${sourceLine(result)}
        </div>
      </div>

      ${pointsStrip}

      ${blockers}

      ${failures.length + warnings.length > 0 ? `
      <!-- Issues Summary Table -->
      <div class="issues-summary" id="fixes">
        <div class="issues-summary-header">
          <span class="issues-summary-title">${
            rankedIssues.length > TOP_ISSUES
              ? `Fix queue: the first ${TOP_ISSUES} of ${rankedIssues.length}, by score points returned`
              : `Fix queue (${rankedIssues.length}), by score points returned`
          }</span>
          ${queueIntroHtml(rankedIssues, pointsOf, result, missingPoints)}
        </div>
        ${fixTable(issueRows.slice(0, TOP_ISSUES))}
        ${
          issueRows.length > TOP_ISSUES
            ? `<details class="more-fixes">
          <summary>The other ${issueRows.length - TOP_ISSUES} ${issueRows.length - TOP_ISSUES === 1 ? 'fix' : 'fixes'}</summary>
          ${fixTable(issueRows.slice(TOP_ISSUES))}
        </details>`
            : ''
        }
      </div>
      ` : ''}

      <!-- Page Snapshot -->
      ${snapshot}

      <!-- Filter Tabs -->
      <h2 class="block-title" id="all-checks">All checks, by category</h2>
      <p class="block-note">Open a category for its findings, or choose what to list: the categories that have it open. <button type="button" class="text-button" id="open-all">Open every category</button></p>
      ${urlFilterOptions ? `
      <div class="url-filter">
        <label class="url-filter-label" for="url-filter">Filter by page</label>
        <select id="url-filter" class="url-filter-select">
          ${urlFilterOptions}
        </select>
      </div>
      ` : pagesCovered}
      <div class="filter-bar">
        <div class="filter-tabs">
          <button class="filter-tab active" data-filter="all">
            All <span class="filter-tab-count">${totalChecks}</span>
          </button>
          <button class="filter-tab" data-filter="fail">
            Failures <span class="filter-tab-count">${failures.length}</span>${advisoryNote(failures)}
          </button>
          <button class="filter-tab" data-filter="warn">
            Warnings <span class="filter-tab-count">${warnings.length}</span>${advisoryNote(warnings)}
          </button>
          <button class="filter-tab" data-filter="pass">
            Passed <span class="filter-tab-count">${passes.length}</span>
          </button>
          ${notMeasured.length > 0 ? `
          <button class="filter-tab" data-filter="notmeasured">
            Not measured <span class="filter-tab-count">${notMeasured.length}</span>
          </button>
          ` : ''}
        </div>
      </div>

      <!-- Category Sections -->
      ${categorySectionsHtml}

      ${sections.join('\n      ')}

      <!-- Footer -->
      <footer class="footer">
        <div class="footer-primary">
          <a href="https://www.npmjs.com/package/@seomator/seo-audit" target="_blank" rel="noopener">SEO Audit Open Source</a>
          &bull; ${result.categoryResults.length} categories &bull; ${ruleCounts.total} checks
        </div>
        <div class="footer-secondary">
          For more free SEO tools, visit
          <a href="${SEOMATOR_TOOL_URL}" target="_blank" rel="noopener">seomator.com/free-seo-audit-tool</a>
        </div>
      </footer>
    </div>
  </main>

  <script>${generateScript(uniqueUrls)}</script>
</body>
</html>`;
}

/**
 * Write HTML report to a file
 * @param result - Audit result
 * @param filePath - Output file path
 */
export async function writeHtmlReport(result: AuditResult, filePath: string): Promise<void> {
  const fs = await import('fs');
  const html = renderHtmlReport(result);
  fs.writeFileSync(filePath, html, 'utf-8');
}
