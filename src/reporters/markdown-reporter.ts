import type { AuditOrigin, AuditResult, CategoryResult, LinkScoreSummary, StoredAuditResult } from '../types.js';
import { printedDetails } from './details.js';
import { RULE_PLACEHOLDER, hasScore } from '../types.js';
import { SITE_WIDE_LABEL, siteWideKind } from './site-wide.js';
import { advisoryPart, advisoryReadings } from '../scoring/rule-tally.js';
import { collectFindings, copiesNote, splitNote, wordingNote, type Finding, type Wording } from './findings.js';
import { formatPoints } from './fix-brief.js';
import { BLOCKERS_NOTE, crawlBlockers } from './crawl-blockers.js';
import { fixFirst } from './fix-first.js';
import { getFixSuggestion } from './fix-suggestions.js';
import { brokenInternalSection } from './internal-links-section.js';
import { LISTED_ENTRIES, commandForList, countOfList, cutText, isAddress, wholeAddress } from './listed-addresses.js';
import { NAMED_IMAGES, imageNames } from './image-names.js';
import { ADVICE_FIELDS } from './own-advice.js';
import { collectIgnoredFindings } from '../rules/overrides.js';
import { coverageLine } from './coverage-line.js';
import { PARTIAL_SCORE, WAITING_NOTE, WAITING_TITLE, interruptedLine, waitingPages } from './interrupted.js';
import { brokenExternalSection, unverifiedExternalSection } from './external-links-section.js';
import { customResults, customSearchRows } from './custom-section.js';
import { notMeasuredGroups } from './not-measured.js';
import { scoreToVerdict } from '../scoring/verdict.js';
import { getCategoryById } from '../categories/index.js';
import { describePair } from '../shared/contrast-pairs.js';
import { WHERE_COMMANDS_WORK, brokenLinksCommand, nextSteps, unverifiedLinksCommand } from './next-steps.js';
import { hasCategoryScore } from '../scoring/category-score.js';

/**
 * Get emoji for score range
 */
function getScoreEmoji(score: number): string {
  if (score >= 90) return ':white_check_mark:';
  if (score >= 70) return ':yellow_circle:';
  if (score >= 50) return ':orange_circle:';
  return ':red_circle:';
}

/**
 * Get score label
 */

/**
 * Get status icon
 */
function getStatusIcon(status: string): string {
  switch (status) {
    case 'pass':
      return ':white_check_mark:';
    case 'warn':
      return ':warning:';
    case 'fail':
      return ':x:';
    default:
      return ':grey_question:';
  }
}

/**
 * Escape text from a page for a markdown report.
 *
 * Markdown punctuation is escaped, and so is HTML: most markdown viewers
 * render inline HTML, and titles, messages and extracted values come from
 * the audited site. Line breaks collapse to a space so a value cannot break
 * out of a table row, and control characters are dropped.
 */
export function escapeMarkdown(text: string | null | undefined): string {
  if (text == null) return '';
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '')
    .replace(/\r\n|[\r\n]/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[|\\`*_{}[\]()#+\-.!]/g, '\\$&');
}

/**
 * A value as inline code, so it can be copied as it is.
 *
 * Nothing is escaped: a backslash or an entity inside a code span is printed
 * literally. A fence longer than any run of backticks in the value keeps the
 * value from closing the span.
 */
export function codeSpan(text: string): string {
  const value = text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '')
    .replace(/\r\n|[\r\n]/g, ' ');
  const longest = Math.max(0, ...(value.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  // One space each side is dropped by the renderer, and keeps a backtick at the edge off the fence
  const pad = longest > 0 ? ' ' : '';
  return `${fence}${pad}${value}${pad}${fence}`;
}

/**
 * Generate Markdown report for audit result
 * @param result - Audit result to render
 * @returns Markdown string
 */
/**
 * Where a finding was seen. A count alone ("8 pages") is not actionable, and
 * listing forty URLs is not readable, so it names a few and counts the rest.
 */
function pageAttribution(finding: Finding): string {
  if (finding.pageCount <= 1 && finding.pages.length <= 1) {
    return finding.pages.length === 1
      ? `- **Page:** ${escapeMarkdown(finding.pages[0])}`
      : '';
  }
  const shown = finding.pages.slice(0, 3).map((p) => escapeMarkdown(p));
  // `pages` is a sample when the audit was stored; the count is of all of them
  const rest = Math.max(finding.pageCount, finding.pages.length) - shown.length;
  const where = shown.length
    ? `${shown.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`
    : 'across the crawl';
  const scope = finding.measuredPages > 0
    ? `${finding.pageCount} of ${finding.measuredPages} pages`
    : `${finding.pageCount} pages`;
  const everywhere = finding.status === 'not-measured' ? null : siteWideKind({ ruleId: finding.ruleId, affectedPages: finding.pageCount, measuredPages: finding.measuredPages });
  // One finding for the whole site is not one per page, so which pages are copies says nothing
  const copies = everywhere && everywhere !== 'every-page' ? '' : copiesNote(finding.copies);
  return `- **Affects:** ${scope}${splitNote(finding.split)}${everywhere ? ` (${SITE_WIDE_LABEL[everywhere]})` : ''} — ${where}${copies ? `; ${copies}` : ''}`;
}

/** One finding of each rule: a rule that said two things has two entries and is one check */
const checksIn = (findings: readonly Finding[]): Finding[] => [...new Map(findings.map((finding) => [finding.ruleId, finding])).values()];

/** The images an image rule names, a line each; none for another rule */
function imageNameLines(result: Parameters<typeof imageNames>[0], origin?: AuditOrigin): string[] {
  const names = imageNames(result);
  const more = names.length - NAMED_IMAGES;
  return [...names.slice(0, NAMED_IMAGES).map((name) => `  - ${escapeMarkdown(name)}`), ...(more > 0 ? [`  - ${moreEntries(names.length, names.length, commandForList(origin, result.ruleId, 'images'))}`] : [])];
}

/** The images an image rule's finding names, and how to fix any finding: what the LLM report says of it */
function fixLines(finding: Finding, origin: AuditOrigin | undefined): string[] {
  const names = imageNameLines(finding, origin);
  return [
    ...(names.length > 0 ? ['- **Images:**', ...names] : []),
    `- **How to fix:** ${escapeMarkdown(getFixSuggestion(finding.ruleId, finding))}`,
  ];
}

/** What lifts a cap, where it has words of its own for it */
const capFix = ({ fix }: { fix?: string }): string => (fix ? ` **How to fix:** ${escapeMarkdown(fix)}` : '');

/** A finding's details, one field a line */
function detailLines({ ruleId, status, details }: Finding, origin: AuditOrigin | undefined, indent: string): string[] {
  return printedDetails(details).flatMap(([key, value]) => {
    // Said as the fix; a check that took no reading has no fix, and says it here
    if (ADVICE_FIELDS.has(key) && status !== 'not-measured') return [];
    const list = details?.[key];
    // Cut as JSON, a list showed the start of its first entry; an entry a line can be read
    if (value.length > SHORT_VALUE && Array.isArray(list)) {
      const left = moreEntries(countOfList(details!, key, list.length), list.length, commandForList(origin, ruleId, key));
      return [
        `${indent}- ${escapeMarkdown(key)}:`,
        ...list.slice(0, LISTED_ENTRIES).map((entry) => `${indent}  - ${codeSpan(cut(entryText(entry)))}`),
        ...(left ? [`${indent}  - ${left}`] : []),
      ];
    }
    return [`${indent}- ${escapeMarkdown(key)}: ${codeSpan(cut(value))}`];
  });
}

/** What a cut list leaves out, of all there were, and where to read it; empty when nothing is left out */
function moreEntries(total: number, recorded: number, rest: ReturnType<typeof commandForList>): string {
  const more = total - LISTED_ENTRIES;
  if (more <= 0) return '';
  const start = `and ${more.toLocaleString('en-US')} more`;
  if (rest?.complete) return `${start}: ${codeSpan(rest.command)}`;
  // A rule can count more than it keeps
  const kept = total > recorded ? `, ${Math.max(0, recorded - LISTED_ENTRIES).toLocaleString('en-US')} of them` : '';
  return `${start}${kept} in the JSON report${rest ? `: ${codeSpan(rest.command)}` : ''}`;
}

/** A list whose JSON is no longer than this stays on one line */
const SHORT_VALUE = 100;
/** Longest value printed; past it, it is page text and not what the rule says */
const LONGEST_VALUE = 500;

/** An address alone is never cut, and no text is cut inside one */
const cut = (text: string, longest = LONGEST_VALUE): string => (isAddress(text) ? wholeAddress(text) : cutText(text, longest));

/** The same for a page beside the first, short: there can be hundreds */
function shortDetailLines(details: Record<string, unknown> | undefined, indent: string): string[] {
  return printedDetails(details)
    .filter(([key]) => !ADVICE_FIELDS.has(key))
    .map(([key, value]) => `${indent}- ${escapeMarkdown(key)}: ${codeSpan(cut(value, SHORT_VALUE))}`);
}

/** One entry of a list in words: "id: menu, count: 3" */
function entryText(entry: unknown): string {
  if (entry === null || typeof entry !== 'object') return String(entry);
  if (Array.isArray(entry)) return entry.map(entryText).join('; ');
  return printedDetails(entry as Record<string, unknown>, { skipEmpty: true })
    .map(([key]) => `${key}: ${entryText((entry as Record<string, unknown>)[key])}`)
    .join(', ');
}

/** Colour pairs a finding names; one theme rarely has more that fail */
const NAMED_PAIRS = 5;

/** The colours behind a contrast finding, the pair on the most pages first */
function pairLines({ contrastPairs = [] }: Finding): string[] {
  if (contrastPairs.length === 0) return [];
  const more = contrastPairs.length - NAMED_PAIRS;
  return [
    '- **Colours to change:**',
    ...contrastPairs.slice(0, NAMED_PAIRS).map((pair) => {
      const where = [pair.pages, pair.elements].map((n) => n.toLocaleString('en-US'));
      return `  - ${escapeMarkdown(describePair(pair))}: ${where[1]} ${pair.elements === 1 ? 'element' : 'elements'} on ${where[0]} ${pair.pages === 1 ? 'page' : 'pages'}`;
    }),
    ...(more > 0 ? [`  - and ${more} more`] : []),
  ];
}

/** The pages the rule said something else on, each with what it said there; folded, because there can be hundreds */
function otherWordings(finding: Finding): string[] {
  if (!finding.others) return [];
  const named = ({ pages, pageCount }: Wording): string => {
    const rest = pageCount - Math.min(pages.length, 3);
    return `${pages.slice(0, 3).map(escapeMarkdown).join(', ')}${pages.length > 0 && rest > 0 ? ` and ${rest} more` : ''}`;
  };
  const pages = finding.others.reduce((sum, wording) => sum + wording.pageCount, 0);
  return [
    '',
    '<details>',
    `<summary>What it says on the other ${pages === 1 ? 'page' : `${pages.toLocaleString('en-US')} pages`}</summary>`,
    '',
    ...finding.others.flatMap((wording) => [
      `- ${[named(wording), escapeMarkdown(wording.message)].filter(Boolean).join(': ')}`,
      ...imageNameLines({ ruleId: finding.ruleId, details: wording.details }),
      ...shortDetailLines(wording.details, '  '),
    ]),
    '',
    '</details>',
  ];
}

/** What to change, how to fix it, and the details of a finding */
export function findingLines(finding: Finding, origin: AuditOrigin | undefined): string[] {
  const details = detailLines(finding, origin, '  ');
  return [...pairLines(finding), ...(finding.status === 'not-measured' ? [] : fixLines(finding, origin)), ...(details.length > 0 ? ['- **Details:**', ...details] : [])];
}

/** Where a finding's other pages are: a stored audit's JSON is a summary too, and names five */
function everyPage(origin: AuditOrigin | undefined): string {
  if (!origin?.commands) return 'the JSON report lists them all.';
  const { pages, findings } = origin.commands;
  return pages ? `this lists them all, with the check's id for ${RULE_PLACEHOLDER}: ${codeSpan(pages)}` : `this lists them all: ${codeSpan(findings)}`;
}

/** The end of a table of links that was cut: how many are left, and where they are */
function moreLinks(more: number, inJson: number, what: string, command: string | undefined): string[] {
  if (more <= 0) return [];
  if (command) return [`+${more} more${what}: ${codeSpan(command)}`, ''];
  return [`+${more} more${what}${inJson < more ? `, ${inJson} of them` : ''} in the JSON report.`, ''];
}

export function renderMarkdownReport(result: StoredAuditResult): string {
  const lines: string[] = [];
  const timestamp = new Date(result.timestamp).toLocaleString();

  // Header
  lines.push('# SEO Audit Report');
  lines.push('');
  lines.push(`**URL:** [${result.url}](${result.url})`);
  lines.push(`**Date:** ${timestamp}`);
  if (result.crawledPages > 1) {
    lines.push(`**Pages Audited:** ${result.crawledPages}`);
  }
  if (result.origin?.auditId) lines.push(`**Audit:** ${codeSpan(result.origin.auditId)}`);
  if (result.origin?.engineVersion) lines.push(`**SEOmator:** ${result.origin.engineVersion}`);
  lines.push('');
  const steps = nextSteps(result.origin);
  if (steps.length > 0) {
    lines.push(`To read more of this audit, run one of these. ${WHERE_COMMANDS_WORK}`, '');
    for (const { what, command } of steps) lines.push(`- ${what}: ${codeSpan(command)}`);
    lines.push('');
  }

  // Overall Score
  lines.push('## Overall Score');
  lines.push('');
  if (!hasScore(result)) {
    lines.push('No pages were audited, so there is no score.');
    lines.push('');
    return lines.join('\n');
  }
  lines.push(`| Score | Rating |`);
  lines.push(`|-------|--------|`);
  const interrupted = interruptedLine(result);
  lines.push(`| **${result.overallScore}/100** ${getScoreEmoji(result.overallScore)} | ${scoreToVerdict(result.overallScore).label}${interrupted ? ' (partial)' : ''} |`);
  lines.push('');
  // A crawl that did not reach its end neither passed nor failed
  lines.push(interrupted
    ? `> :warning: **${interrupted}.** ${PARTIAL_SCORE}`
    : result.overallScore >= 70
      ? '> :white_check_mark: **Audit passed** (score >= 70)'
      : '> :x: **Audit failed** (score < 70)');
  lines.push('');
  if (result.scoreCap) {
    lines.push(`Capped from **${result.scoreCap.uncappedScore}**, the category average:`);
    lines.push('');
    for (const cap of result.scoreCap.caps) {
      lines.push(`- ${escapeMarkdown(cap.reason)}${capFix(cap)}`);
    }
    lines.push('');
  }
  if (result.waivedCaps) {
    lines.push('Waived for staging, would cap the score in production:');
    lines.push('');
    for (const cap of result.waivedCaps) {
      lines.push(`- ${escapeMarkdown(cap.reason)} (cap ${cap.ceiling})${capFix(cap)}`);
    }
    lines.push('');
  }

  const blockers = crawlBlockers(result);
  if (blockers.length > 0) {
    lines.push('## Crawling and Indexing Blockers', '');
    lines.push(BLOCKERS_NOTE, '');
    for (const { ruleId, message, effect, fix } of blockers) {
      lines.push(`- **${escapeMarkdown(message)}** (${codeSpan(ruleId)}). ${escapeMarkdown(effect)}.`, `  - **How to fix:** ${escapeMarkdown(fix)}`);
    }
    lines.push('');
  }

  // The lists below come failures first; this one is by what each fix gives back
  const first = fixFirst(result);
  if (first.fixes.length > 0) {
    lines.push('## Fix First', '');
    lines.push(`The ${first.fixes.length === first.total ? '' : `first ${first.fixes.length} of `}${first.total} ${first.total === 1 ? 'check' : 'checks'} to fix, by the score points each gives back. The score is missing ${first.missingPoints.toFixed(1)}.`, '');
    if (first.note) lines.push(`> ${first.note}`, '');
    lines.push('| Points | Rule | Pages | Fix |', '|--------|------|-------|-----|');
    for (const { ruleId, points, pages, measuredPages, fix } of first.fixes) {
      lines.push(`| ${escapeMarkdown(formatPoints(points))} | ${codeSpan(ruleId)} | ${pages} of ${measuredPages} | ${escapeMarkdown(fix)} |`);
    }
    lines.push('');
  }

  // Category Breakdown
  lines.push('## Category Breakdown');
  lines.push('');
  // "Not measured" is its own column so a category cannot show a high score
  // beside a warning count that is really a list of checks that never ran.
  const anyNotMeasured = result.categoryResults.some((c) => (c.notMeasuredCount ?? 0) > 0);

  if (anyNotMeasured) {
    lines.push('| Category | Score | Passed | Warnings | Failed | Not measured |');
    lines.push('|----------|-------|--------|----------|--------|--------------|');
  } else {
    lines.push('| Category | Score | Passed | Warnings | Failed |');
    lines.push('|----------|-------|--------|----------|--------|');
  }

  for (const categoryResult of result.categoryResults) {
    const category = getCategoryById(categoryResult.categoryId);
    const categoryName = category?.name ?? categoryResult.categoryId;
    const score = hasCategoryScore(categoryResult) ? `${categoryResult.score} ${getScoreEmoji(categoryResult.score)}` : 'not measured';

    const row =
      `| ${escapeMarkdown(categoryName)} | ${score} ` +
      `| ${categoryResult.passCount} | ${categoryResult.warnCount} | ${categoryResult.failCount} |`;

    lines.push(anyNotMeasured ? `${row} ${categoryResult.notMeasuredCount ?? 0} |` : row);
  }
  lines.push('');
  if ((result.crawledPages ?? 1) > 1) {
    lines.push('Each count is one check on one page, so a problem of the whole site counts once for every page.', '', `A finding names three of its pages; ${everyPage(result.origin)}`, '');
  }

  const coverage = coverageLine(result);
  if (coverage) {
    lines.push(`> ${coverage}`);
    lines.push('');
  }

  // One entry per problem, ranked. A crawl produces one rule result per rule
  // per page, so listing them raw repeated the same finding once per page.
  const findings = collectFindings(result);
  const failures = findings.filter((f) => f.status === 'fail');
  const warnings = findings.filter((f) => f.status === 'warn');

  const inBrackets = (text: string): string => (text ? ` (${text})` : '');

  // Failures Section
  if (failures.length > 0) {
    lines.push('## :x: Failures');
    lines.push('');
    lines.push(`Found ${checksIn(failures).length} failing ${checksIn(failures).length === 1 ? 'check' : 'checks'}${inBrackets(advisoryPart(checksIn(failures)))}, most important first:`);
    lines.push('');

    for (const f of failures) {
      lines.push(`### ${codeSpan(f.ruleId)}`);
      lines.push('');
      lines.push(`- **Category:** ${escapeMarkdown(f.categoryName)}`);
      lines.push(`- **Status:** ${getStatusIcon(f.status)} Failed${f.advisory ? ' (advisory: not scored)' : ''}`);
      lines.push(`- **Message${f.ofFirstPage ? ' (first page; others may differ)' : wordingNote(f.pageCount, f.others, f.numbersVary)}:** ${escapeMarkdown(f.message)}`);
      const where = pageAttribution(f);
      if (where) lines.push(where);
      lines.push(...findingLines(f, result.origin));
      lines.push(...otherWordings(f));
      lines.push('');
    }
  }

  // Warnings Section
  if (warnings.length > 0) {
    lines.push('## :warning: Warnings');
    lines.push('');
    lines.push(`Found ${checksIn(warnings).length} ${checksIn(warnings).length === 1 ? 'check' : 'checks'} with a warning${inBrackets(advisoryPart(checksIn(warnings)))}, most important first:`);
    lines.push('');

    for (const f of warnings) {
      lines.push(`### ${codeSpan(f.ruleId)}`);
      lines.push('');
      lines.push(`- **Category:** ${escapeMarkdown(f.categoryName)}`);
      lines.push(`- **Status:** ${getStatusIcon(f.status)} Warning${f.advisory ? ' (advisory: not scored)' : ''}`);
      lines.push(`- **Message${f.ofFirstPage ? ' (first page; others may differ)' : wordingNote(f.pageCount, f.others, f.numbersVary)}:** ${escapeMarkdown(f.message)}`);
      const where = pageAttribution(f);
      if (where) lines.push(where);
      lines.push(...findingLines(f, result.origin));
      lines.push(...otherWordings(f));
      lines.push('');
    }
  }

  const unmeasured = notMeasuredGroups(result);
  if (unmeasured.length > 0) {
    lines.push('## Not measured', '', 'These checks took no reading, and do not change the score.', '');
    lines.push('| Reason | Checks | What to do |', '|--------|-------:|------------|');
    for (const { label, action, checks } of unmeasured) lines.push(`| ${escapeMarkdown(label)} | ${checks.length} | ${action ? escapeMarkdown(action) : ''} |`);
    lines.push('');
    for (const { label, checks } of unmeasured) {
      lines.push('<details>', `<summary>${escapeMarkdown(label)} (${checks.length})</summary>`, '');
      for (const { ruleId, message } of checks) lines.push(`- \`${ruleId}\`: ${escapeMarkdown(message)}`);
      lines.push('', '</details>', '');
    }
  }

  if (result.interrupted && result.interrupted.skippedRules.length > 0) {
    lines.push('## Did not run', '', 'The crawl was interrupted before these checks, which need the whole site.', '');
    if (result.interrupted.skippedRulesNote) lines.push(result.interrupted.skippedRulesNote, '');
    for (const ruleId of result.interrupted.skippedRules) lines.push(`- ${codeSpan(ruleId)}`);
    lines.push('');
  }

  const waiting = result.interrupted?.waitingRules ?? [];
  if (waiting.length > 0) {
    lines.push(`## ${WAITING_TITLE}`, '', WAITING_NOTE, '');
    for (const { ruleId } of waiting) lines.push(`- ${codeSpan(ruleId)}: ${waitingPages(result, ruleId)}`);
    lines.push('');
  }

  // What `[rules.override]` hid, folded so it never vanishes silently
  const ignored = collectIgnoredFindings(result);
  if (ignored.length > 0) {
    lines.push('<details>');
    lines.push(`<summary>Ignored by config (${ignored.length})</summary>`);
    lines.push('');
    for (const i of ignored) {
      lines.push(`- ${codeSpan(i.ruleId)} (${i.status === 'fail' ? 'failed' : 'warning'})`);
    }
    lines.push('');
    lines.push('</details>');
    lines.push('');
  }

  // Summary
  // The category table's own numbers. It used to set checks passed on every
  // page beside findings grouped across pages, and add the two together.
  const total = (count: (cat: CategoryResult) => number | undefined): number =>
    result.categoryResults.reduce((sum, cat) => sum + (count(cat) ?? 0), 0);
  const totalPassed = total((cat) => cat.passCount);
  const totalWarnings = total((cat) => cat.warnCount);
  const totalFailures = total((cat) => cat.failCount);
  const totalNotMeasured = total((cat) => cat.notMeasuredCount);
  const totalAdvisory = total(advisoryReadings);
  const totalChecks = totalPassed + totalWarnings + totalFailures + totalNotMeasured + totalAdvisory;

  const brokenInternal = brokenInternalSection(result, 50);
  if (brokenInternal) {
    lines.push('## Broken internal links', '', '| Target | Answer | Linked from |', '|--------|--------|-------------|');
    for (const { url, reason, pages, pageCount } of brokenInternal.targets) {
      const more = pageCount - pages.length;
      const from = pages.length > 0 ? `${pages.map(escapeMarkdown).join(', ')}${more > 0 ? `, +${more} more` : ''}` : 'no other page';
      lines.push(`| ${escapeMarkdown(url)} | ${escapeMarkdown(reason)} | ${from} |`);
    }
    lines.push('', ...moreLinks(brokenInternal.moreTargets, brokenInternal.moreTargets, ' broken targets', brokenLinksCommand(result.origin, 'internal')));
  }

  const brokenExternal = brokenExternalSection(result, 50, 3);
  if (brokenExternal) {
    lines.push('## Broken external links');
    lines.push('');
    lines.push('| Target | Answer | Linked from |');
    lines.push('|--------|--------|-------------|');
    for (const target of brokenExternal.targets) {
      const more = target.morePages > 0 ? `, +${target.morePages} more` : '';
      lines.push(`| ${escapeMarkdown(target.url)} | ${escapeMarkdown(target.reason)} | ${target.pages.map(escapeMarkdown).join(', ')}${more} |`);
    }
    lines.push('');
    lines.push(...moreLinks(brokenExternal.moreTargets, brokenExternal.moreInJson, ' broken targets', brokenLinksCommand(result.origin, 'external')));
    if (brokenExternal.aside) lines.push(`Also: ${brokenExternal.aside}.`);
    lines.push('');
  }

  const unverified = unverifiedExternalSection(result);
  if (unverified) {
    lines.push('## External links that could not be verified', '', 'Neither working nor broken as far as this check can tell. Open them to see.', '');
    lines.push('| Target | Reason | Pages |', '|--------|--------|-------|');
    for (const target of unverified.targets) lines.push(`| ${escapeMarkdown(target.url)} | ${escapeMarkdown(target.reason)} | ${target.linkedFromCount} |`);
    lines.push('');
    lines.push(...moreLinks(unverified.moreTargets, unverified.moreInJson, '', unverifiedLinksCommand(result.origin)));
  }

  const custom = customResults(result);
  if (custom) {
    lines.push('## Custom checks', '', 'From `[[custom.search]]` and `[[custom.extract]]` in seomator.toml. Not scored.', '');
    const rows = customSearchRows(custom);
    if (rows.length > 0) {
      lines.push('| Search | Result | Pages |', '|--------|--------|-------|');
      for (const row of rows) lines.push(`| ${escapeMarkdown(row.name)} | ${row.outcome} | ${escapeMarkdown(row.summary)} |`);
      lines.push('');
      for (const row of rows.filter((r) => r.failingPages.length > 0)) {
        lines.push(`**${escapeMarkdown(row.name)}** fails on:`, '');
        for (const page of row.failingPages) lines.push(`- ${escapeMarkdown(page)}`);
        lines.push('');
      }
    }
    // One row per value, so the table pastes into a spreadsheet
    const values = custom.extractions.flatMap((e) => e.pages.flatMap((p) => p.values.map((v) => [e.name, p.url, v])));
    if (values.length > 0) {
      lines.push('| Extraction | Page | Value |', '|------------|------|-------|');
      for (const [name, url, value] of values) lines.push(`| ${escapeMarkdown(name)} | ${escapeMarkdown(url)} | ${escapeMarkdown(value)} |`);
      lines.push('');
    }
  }

  const linkSummary = result.extras?.linkScoreSummary as LinkScoreSummary | undefined;
  if (linkSummary && linkSummary.pages > 1) {
    lines.push('## Link Score');
    lines.push('');
    lines.push(`Internal link strength of the ${linkSummary.pages} crawled pages, 0 to 100. A metric: it changes no score.`);
    lines.push('');
    const table = (title: string, pages: LinkScoreSummary['top']) => {
      lines.push(`**${title}**`, '', '| Page | Link Score |', '|------|-----------:|');
      for (const page of pages) lines.push(`| ${escapeMarkdown(page.url)} | ${page.score.toFixed(1)} |`);
      lines.push('');
    };
    table('Best linked', linkSummary.top);
    if (linkSummary.lowestIndexable.length > 0) table('Weakest indexable pages', linkSummary.lowestIndexable);
  }

  lines.push('## Summary');
  lines.push('');
  if (result.crawledPages > 1) {
    lines.push('Each check counts once for each page it ran on.');
    lines.push('');
  }
  lines.push('| Metric | Count |');
  lines.push('|--------|-------|');
  lines.push(`| Total Checks | ${totalChecks} |`);
  lines.push(`| :white_check_mark: Passed | ${totalPassed} |`);
  lines.push(`| :warning: Warnings | ${totalWarnings} |`);
  lines.push(`| :x: Failures | ${totalFailures} |`);
  if (totalNotMeasured > 0) lines.push(`| Not measured | ${totalNotMeasured} |`);
  if (totalAdvisory > 0) lines.push(`| Advisory (not scored) | ${totalAdvisory} |`);
  lines.push('');

  // Footer
  lines.push('---');
  lines.push('');
  lines.push('*Generated by [SEOmator CLI](https://www.npmjs.com/package/@seomator/seo-audit)*');

  return lines.join('\n');
}

/**
 * Write Markdown report to a file
 * @param result - Audit result
 * @param filePath - Output file path
 */
export async function writeMarkdownReport(result: AuditResult, filePath: string): Promise<void> {
  const fs = await import('fs');
  const markdown = renderMarkdownReport(result);
  fs.writeFileSync(filePath, markdown, 'utf-8');
}
