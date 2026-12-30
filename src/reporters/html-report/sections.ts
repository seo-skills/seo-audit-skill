/**
 * Sections of the HTML report beside the findings: page snapshot, custom
 * checks, Link Score, broken external links, and the report of an audit with
 * no pages.
 */
import type { AuditResult, LinkScoreSummary, PageSnapshot, StoredAuditResult } from '../../types.js';
import { agentLine } from '../fix-brief.js';
import { brokenExternalSection, unverifiedExternalSection } from '../external-links-section.js';
import { customResults, customSearchRows } from '../custom-section.js';
import { notMeasuredGroups } from '../not-measured.js';
import { getRuleById } from '../../rules/registry.js';
import type { AggregatedIssue } from './issues.js';
import { AGENT_EMBLEM, SEOMATOR_FAVICON } from './brand.js';
import { escapeHtml, hostnameOf, shortUrlsOf } from './format.js';
import { generateStyles } from './styles.js';

/**
 * The agent's one sentence over the fix queue, in the same wording the
 * dashboard prints (`fix-brief.ts`). The queue starts at 01 with no fix
 * featured above it; the score leads the report.
 */
export function queueIntroHtml(
  ranked: AggregatedIssue[],
  pointsOf: (issue: AggregatedIssue) => number,
  result: AuditResult,
  totalMissing: number
): string {
  // One entry per rule: a live crawl can list a rule as a failure and a warning
  const seen = new Set<string>();
  const fixes = ranked.filter((issue) => !seen.has(issue.ruleId) && seen.add(issue.ruleId)).map((issue) => ({ issue, points: pointsOf(issue) }));
  return `<div class="fb-dock">${AGENT_EMBLEM}<span class="fb-say">${escapeHtml(agentLine(fixes, result, totalMissing))}</span></div>`;
}

/**
 * Render the page snapshot: headline counts, the search and social previews,
 * and the heading outline.
 *
 * Returns an empty string for crawl runs, which have many pages and therefore
 * no single page to preview.
 *
 * @param page - Snapshot captured during the audit
 * @param url - Audited URL, shown in the search preview
 */
export function renderPageSnapshot(page: PageSnapshot | undefined, url: string): string {
  if (!page) return '';

  const { metrics } = page;
  const metricCards = [
    { value: metrics.wordCount.toLocaleString(), label: 'Words' },
    { value: String(metrics.internalLinks), label: 'Internal Links' },
    { value: String(metrics.externalLinks), label: 'External Links' },
    { value: String(metrics.images), label: 'Images' },
    { value: `${metrics.textRatio}%`, label: 'Text Ratio' },
    { value: String(page.headings.length), label: 'Headings' },
  ]
    .map(
      (m) => `
        <div class="snapshot-metric">
          <span class="snapshot-metric-value">${escapeHtml(m.value)}</span>
          <span class="snapshot-metric-label">${escapeHtml(m.label)}</span>
        </div>`
    )
    .join('');

  // Fall back the way the platforms themselves do: a social card with no
  // og:title shows the page title, so the preview should too.
  const socialTitle = page.og.title ?? page.title;
  const socialDescription = page.og.description ?? page.description;
  const missing = (what: string) => `<span class="snapshot-missing">No ${escapeHtml(what)}</span>`;

  const socialCard = `
    <div class="social-card">
      ${
        page.og.image
          ? `<img class="social-card-image" src="${escapeHtml(page.og.image)}" alt="" loading="lazy">`
          : ''
      }
      <div class="social-card-body">
        <div class="social-card-site">${escapeHtml(page.og.siteName ?? hostnameOf(url))}</div>
        <div class="social-card-title">${socialTitle ? escapeHtml(socialTitle) : missing('og:title or title')}</div>
        <div class="social-card-description">${
          socialDescription ? escapeHtml(socialDescription) : missing('og:description or meta description')
        }</div>
      </div>
    </div>`;

  const outline = page.headings.length
    ? `<ol class="heading-outline">${page.headings
        .map(
          (h) => `
        <li style="padding-left: ${(h.level - 1) * 14}px">
          <span class="heading-level h${h.level}">H${h.level}</span>
          <span class="heading-text">${escapeHtml(h.text)}</span>
        </li>`
        )
        .join('')}</ol>`
    : `<p class="snapshot-missing">No headings found on the page</p>`;

  return `
      <div class="snapshot-metrics">${metricCards}</div>
      <div class="snapshot-panels">
        <section class="snapshot-panel">
          <h2 class="snapshot-panel-title">Search &amp; Social Preview</h2>
          <div class="snapshot-subtitle">Google result</div>
          <div class="serp-preview">
            <div class="serp-url">${escapeHtml(page.canonical ?? url)}</div>
            <div class="serp-title">${page.title ? escapeHtml(page.title) : missing('title tag')}</div>
            <div class="serp-description">${
              page.description ? escapeHtml(page.description) : missing('meta description')
            }</div>
          </div>
          <div class="snapshot-subtitle">Social card${
            page.twitterCard ? ` (twitter:card = ${escapeHtml(page.twitterCard)})` : ''
          }</div>
          ${socialCard}
        </section>
        <section class="snapshot-panel">
          <h2 class="snapshot-panel-title">Heading Outline</h2>
          ${outline}
        </section>
      </div>`;
}

/** Why checks took no reading: one row per reason, with its checks folded away */
export function renderNotMeasured(result: AuditResult): string {
  const groups = notMeasuredGroups(result);
  if (groups.length === 0) return '';
  const rows = groups
    .map(
      ({ label, action, checks }) => `<tr class="issue-row"><td>${escapeHtml(label)}</td><td><details><summary>${checks.length} check${checks.length === 1 ? '' : 's'}</summary>${checks
        .map(({ ruleId, message }) => `<div><span class="rule-id">${escapeHtml(ruleId)}</span> ${escapeHtml(message)}</div>`)
        .join('')}</details></td><td>${escapeHtml(action ?? '')}</td></tr>`
    )
    .join('');
  return `<section class="category-progress-section" id="not-measured">
        <div class="category-progress-title">Not measured, by reason (no effect on the score)</div>
        <table class="issues-table"><thead><tr><th>Reason</th><th>Checks</th><th>What to do</th></tr></thead><tbody>${rows}</tbody></table>
      </section>`;
}

/** The checks an interrupted crawl never got to; empty for a run that reached its end */
export function renderDidNotRun({ interrupted }: AuditResult): string {
  if (!interrupted || interrupted.skippedRules.length === 0) return '';
  const rows = interrupted.skippedRules
    .map((ruleId) => `<tr class="issue-row"><td>${escapeHtml(getRuleById(ruleId)?.name ?? ruleId)}</td><td><span class="rule-id">${escapeHtml(ruleId)}</span></td></tr>`)
    .join('');
  return `
      <section class="category-progress-section" id="did-not-run">
        <div class="category-progress-title">Did not run: the crawl was interrupted before these ${interrupted.skippedRules.length} checks</div>
        <table class="issues-table"><thead><tr><th>Check</th><th>Id</th></tr></thead><tbody>${rows}</tbody></table>
      </section>`;
}

/** The team's own searches and extractions, not scored */
export function renderCustomChecks(result: AuditResult): string {
  const custom = customResults(result);
  if (!custom) return '';
  const getShortUrl = shortUrlsOf(result);
  const searches = customSearchRows(custom)
    .map(
      (row) => `<tr class="issue-row"><td>${escapeHtml(row.name)}</td><td>${row.outcome}</td><td>${escapeHtml(row.summary)}${
        row.failingPages.length > 0 ? `<br>${row.failingPages.slice(0, 10).map((p) => `<span class="issue-row-url" title="${escapeHtml(p)}">${escapeHtml(getShortUrl(p))}</span>`).join('<br>')}${row.failingPages.length > 10 ? `<br>and ${row.failingPages.length - 10} more; the JSON report lists every page` : ''}` : ''
      }</td></tr>`
    )
    .join('');
  const values = custom.extractions
    .flatMap((e) => e.pages.flatMap((p) => p.values.map((v) => `<tr class="issue-row"><td>${escapeHtml(e.name)}</td><td><span class="issue-row-url" title="${escapeHtml(p.url)}">${escapeHtml(getShortUrl(p.url))}</span></td><td>${escapeHtml(v)}</td></tr>`)))
    .join('');
  return `<section class="category-progress-section" id="custom-checks">
        <div class="category-progress-title">Custom checks (not scored)</div>
        ${searches ? `<table class="issues-table"><thead><tr><th>Search</th><th>Result</th><th>Pages</th></tr></thead><tbody>${searches}</tbody></table>` : ''}
        ${values ? `<table class="issues-table"><thead><tr><th>Extraction</th><th>Page</th><th>Value</th></tr></thead><tbody>${values}</tbody></table>` : ''}
      </section>`;
}

/** Internal Link Score: the best-linked pages and the weakest indexable ones */
export function renderLinkScores(result: AuditResult): string {
  const summary = result.extras?.linkScoreSummary as LinkScoreSummary | undefined;
  if (!summary || summary.pages <= 1) return '';
  const getShortUrl = shortUrlsOf(result);
  const rows = (pages: LinkScoreSummary['top']) =>
    pages
      .map((p) => `<tr class="issue-row"><td><span class="issue-row-url" title="${escapeHtml(p.url)}">${escapeHtml(getShortUrl(p.url))}</span></td><td>${p.score.toFixed(1)}</td></tr>`)
      .join('');
  const table = (title: string, pages: LinkScoreSummary['top']) =>
    `<div class="category-progress-title">${title}</div><table class="issues-table"><thead><tr><th>Page</th><th>Link Score</th></tr></thead><tbody>${rows(pages)}</tbody></table>`;
  return `<section class="category-progress-section" id="link-score">
        <div class="category-progress-title">Link Score (internal links, 0-100; changes no score)</div>
        ${table('Best linked', summary.top)}
        ${summary.lowestIndexable.length > 0 ? table('Weakest indexable pages', summary.lowestIndexable) : ''}
      </section>`;
}

/** Broken external links, one row per dead target with the pages that link to it */
export function renderBrokenExternal(result: AuditResult): string {
  const section = brokenExternalSection(result, 100, 5);
  if (!section) return renderUnverifiedExternal(result);
  const getShortUrl = shortUrlsOf(result);
  const rows = section.targets
    .map(
      (t) => `<tr class="issue-row">
            <td><span class="issue-row-url" title="${escapeHtml(t.url)}">${escapeHtml(t.url)}</span></td>
            <td>${escapeHtml(t.reason)}</td>
            <td>${t.pages.map((p) => `<span class="issue-row-url" title="${escapeHtml(p)}">${escapeHtml(getShortUrl(p))}</span>`).join('<br>')}${t.morePages > 0 ? `<br>+${t.morePages} more` : ''}</td>
          </tr>`
    )
    .join('');
  return `<section class="category-progress-section" id="broken-external-links">
        <div class="category-progress-title">Broken external links (${section.targets.length + section.moreTargets})</div>
        <table class="issues-table">
          <thead><tr><th>Target</th><th>Answer</th><th>Linked from</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        ${section.moreTargets > 0 ? `<p>+${section.moreTargets} more in the JSON report.</p>` : ''}
        ${section.aside ? `<p>Also: ${escapeHtml(section.aside)}.</p>` : ''}
      </section>${renderUnverifiedExternal(result)}`;
}

/** The external links that a reader has to open to know */
function renderUnverifiedExternal(result: AuditResult): string {
  const section = unverifiedExternalSection(result, 100);
  if (!section) return '';
  const rows = section.targets
    .map((t) => `<tr class="issue-row"><td><span class="issue-row-url" title="${escapeHtml(t.url)}">${escapeHtml(t.url)}</span></td><td>${escapeHtml(t.reason)}</td><td>${t.linkedFromCount}</td></tr>`)
    .join('');
  return `<section class="category-progress-section" id="unverified-external-links">
        <div class="category-progress-title">External links that could not be verified (${section.count})</div>
        <table class="issues-table">
          <thead><tr><th>Target</th><th>Reason</th><th>Pages</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        ${section.moreTargets > 0 ? `<p>+${section.moreTargets} more in the JSON report.</p>` : ''}
      </section>`;
}

/** The report of a crawl cut short before its first page: where it stood, and no score */
export function renderNoPages(result: StoredAuditResult): string {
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
  <main class="content">
    <h1>${escapeHtml(result.url)}</h1>
    <p>${new Date(result.timestamp).toLocaleString()}</p>
    <p><strong>No pages were audited, so there is no score.</strong></p>
  </main>
</body>
</html>`;
}
