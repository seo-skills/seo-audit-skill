import chalk from 'chalk';
import type { AuditResult, LinkScoreSummary, RuleResult, RuleStatus, StoredAuditResult } from '../types.js';
import { printedDetails } from './details.js';
import { hasScore } from '../types.js';
import { getCategoryById } from '../categories/index.js';
import {
  getLetterGrade,
  formatScoreWithGrade,
  renderCompactBar,
  getScoreColor,
  renderSeparator,
} from './banner.js';
import { isNotMeasured } from '../rules/define-rule.js';
import { rulePriority } from '../rules/priority.js';
import { collectIgnoredFindings, isIgnoredByConfig } from '../rules/overrides.js';
import { coversSeveralHosts, pageLabel } from '../pages/page-label.js';
import { coverageLine } from './coverage-line.js';
import { PARTIAL_SCORE, WAITING_NOTE, WAITING_TITLE, interruptedLine, waitingPages } from './interrupted.js';
import { brokenExternalSection } from './external-links-section.js';
import { customResults, customSearchRows } from './custom-section.js';
import { WAITING, notMeasuredGroups, notMeasuredReason } from './not-measured.js';
import type { OverridePriority } from '../types.js';
import { addWording, copiesIn, copiesNote, findingKey, mostCommonFirst, pagesNamingAnother, reportRank, wordingNote, type Finding, type Wording } from './findings.js';
import { NAMED_IMAGES, imageNames } from './image-names.js';
import { adviceSpread, givesWay, type AdviceDiffers } from './fix-kinds.js';
import { getFixSuggestion } from './fix-suggestions.js';
import { ADVICE_FIELDS, ownAdvice } from './own-advice.js';
import { advisoryFindings, measuredPages, pagesOfResult, ruleTallies } from '../scoring/rule-tally.js';
import { SITE_WIDE_LABEL, siteWideKind } from './site-wide.js';
import type { RuleSummary } from '../dashboard/contract.js';
import { getRuleById } from '../rules/registry.js';
import { counted } from '../rules/count.js';
import { hasCategoryScore } from '../scoring/category-score.js';

/**
 * Grouped issue for display
 */
interface GroupedIssue {
  ruleId: string;
  ruleName: string;
  status: RuleStatus;
  message: string;
  /** What the rule said on the other pages, when it names something else there */
  others?: Wording[];
  /** The numbers of `message` are the first page's */
  numbersVary?: true;
  /** How many of `pages` name another URL as their canonical */
  copies?: number;
  /** Carried through so unmeasured checks can be labelled as such, not as warnings. */
  weight?: number;
  /** Why a not-measured check took no reading */
  reason?: string;
  pages: string[];
  /** Pages affected; more than `pages` names when a stored audit kept a sample */
  pageCount: number;
  /** Pages of a stored row that failed and that warned, when it holds both */
  split?: Finding['split'];
  /** Reported, never counted in the score */
  advisory: boolean;
  details: Array<{ key: string; value: string }>;
  /** What an image rule found, one line per image */
  images: Set<string>;
  /** How to fix it; for a check that took no reading, what the check itself says to do about that */
  advice: string | null;
  /** A stored row says itself that its pages have different advice */
  adviceDiffers?: AdviceDiffers;
  /** Set once grouping is done; see the sort in `groupIssuesByCategory`. */
  priority: number;
  /** Pages of the audit the rule took a reading on, passes included */
  checkedPages: number;
  /** `[rules.override]` priority, when the config set one */
  override?: OverridePriority;
}

/**
 * Category with grouped issues
 */
interface CategoryIssues {
  categoryId: string;
  categoryName: string;
  /** The category's own counts, the ones the breakdown above the issues shows */
  errorCount: number;
  warningCount: number;
  /** Readings of advisory rules, in neither of the two above */
  advisoryCount: number;
  /** Checks that took no reading; listed, but not counted as warnings. */
  notMeasuredCount: number;
  issues: GroupedIssue[];
}

/**
 * The name to show for a rule.
 *
 * Rules declare a `name` when they are defined ("Page Depth", "About Page
 * Link"); the registry is the place to ask for it. Titleizing the id instead
 * produced labels like "Links Depth" and "Eeat About Page".
 *
 * Falls back to the titleized id for results read back from storage whose rule
 * is no longer registered.
 *
 * @param ruleId - The rule identifier from the result
 * @returns The registered rule name, or a readable form of the id
 */
function displayNameFor(ruleId: string): string {
  const registered = getRuleById(ruleId);
  if (registered) {
    return registered.name;
  }
  return ruleId
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/**
 * Extract page URL from rule result details
 */
function getPageUrl(result: RuleResult): string | null {
  if (result.details?.pageUrl) {
    return String(result.details.pageUrl);
  }
  if (result.details?.url) {
    return String(result.details.url);
  }
  return null;
}


/**
 * Group issues by category, rule, status and message
 */
function groupIssuesByCategory(result: AuditResult): CategoryIssues[] {
  const categoryMap = new Map<string, CategoryIssues>();
  // `${categoryId}:${ruleId}:${status}:${findingKey}` -> the group, so a group is
  // found in constant time instead of by re-normalising every candidate.
  const groupsByKey = new Map<string, GroupedIssue>();
  // What each group already lists, for the same reason: a finding on every
  // page of a 5,000-page crawl searched its own growing list 5,000 times.
  const listed = new Map<GroupedIssue, { wordings: Map<string, Wording>; details: Set<string>; pageDetails: Array<RuleResult['details']> }>();

  for (const categoryResult of result.categoryResults) {
    const category = getCategoryById(categoryResult.categoryId);
    const categoryName = category?.name ?? categoryResult.categoryId;
    const checkedByRule = new Map(ruleTallies(categoryResult).map((rule) => [rule.ruleId, measuredPages(rule)]));

    for (const ruleResult of categoryResult.results) {
      if (ruleResult.status === 'pass') continue;
      // Hidden by `[rules.override]`; counted in the footer instead.
      if (isIgnoredByConfig(ruleResult)) continue;

      // Get or create category entry
      if (!categoryMap.has(categoryResult.categoryId)) {
        categoryMap.set(categoryResult.categoryId, {
          categoryId: categoryResult.categoryId,
          categoryName,
          errorCount: categoryResult.failCount,
          warningCount: categoryResult.warnCount,
          advisoryCount: 0,
          notMeasuredCount: categoryResult.notMeasuredCount ?? 0,
          issues: [],
        });
      }

      const categoryIssues = categoryMap.get(categoryResult.categoryId)!;

      const pageUrl = getPageUrl(ruleResult);
      const seenOn = pagesOfResult(ruleResult, pageUrl);
      if (ruleResult.advisory && !isNotMeasured(ruleResult)) categoryIssues.advisoryCount += seenOn.count;

      // Find existing issue group or create new one.
      //
      // Keyed through a Map rather than a linear `find` that re-normalised
      // every candidate message on every comparison: that was O(n*m) with
      // eight regex replaces per step — invisible on an 8-page audit, roughly
      // 10^8 regex applications on a 1,000-page crawl.
      const status = isNotMeasured(ruleResult) ? 'not-measured' : ruleResult.status;
      const groupKey = `${categoryResult.categoryId}:${ruleResult.ruleId}:${status}:${findingKey(ruleResult.ruleId, ruleResult.message)}`;

      let existingIssue = groupsByKey.get(groupKey);

      if (!existingIssue) {
        existingIssue = {
          ruleId: ruleResult.ruleId,
          ruleName: displayNameFor(ruleResult.ruleId),
          status: ruleResult.status,
          message: ruleResult.message,
          weight: ruleResult.weight,
          ...(ruleResult.reason && { reason: ruleResult.reason }),
          pages: [],
          pageCount: 0,
          advisory: ruleResult.advisory === true,
          details: [],
          images: new Set(),
          advice: null,
          priority: 0,
          checkedPages: (ruleResult as Partial<RuleSummary>).measuredPages ?? checkedByRule.get(ruleResult.ruleId) ?? 0,
          ...(ruleResult.overridden?.priority && { override: ruleResult.overridden.priority }),
        };
        categoryIssues.issues.push(existingIssue);
        groupsByKey.set(groupKey, existingIssue);
        listed.set(existingIssue, { wordings: new Map(), details: new Set(), pageDetails: [] });
      }
      const known = listed.get(existingIssue)!;

      known.pageDetails.push(ruleResult.details);
      addWording(known.wordings, ruleResult, seenOn.urls, seenOn.count);
      existingIssue.pageCount += seenOn.count;
      const { failedPages, warnedPages, adviceDiffers } = ruleResult as Partial<RuleSummary>;
      if (adviceDiffers) existingIssue.adviceDiffers = adviceDiffers;
      if (failedPages && warnedPages) existingIssue.split = { failed: failedPages, warned: warnedPages };

      for (const name of imageNames(ruleResult)) existingIssue.images.add(name);

      // Collect non-URL details
      if (ruleResult.details) {
        for (const [key, strValue] of printedDetails(ruleResult.details)) {
          if (key === 'pageUrl' || key === 'url' || ADVICE_FIELDS.has(key)) continue;
          // Only add if not already present
          const entry = `${key}\0${strValue}`;
          if (!known.details.has(entry)) {
            known.details.add(entry);
            existingIssue.details.push({ key, value: strValue });
          }
        }
      }
    }
  }

  // Sort categories by error count (most errors first)
  const categories = Array.from(categoryMap.values());
  categories.sort((a, b) => {
    // Sort by errors first, then warnings
    if (b.errorCount !== a.errorCount) return b.errorCount - a.errorCount;
    return b.warningCount - a.warningCount;
  });

  // Rank within each category. The categories are ordered by how much is wrong
  // in them; inside one, issues were left in the order their rules happened to
  // register, so a weight-1 warning could print above a weight-25 one. This is
  // the same ranking the HTML, markdown and LLM reports use, so every surface
  // answers "what first?" the same way.
  const copies = pagesNamingAnother(result);
  for (const category of categories) {
    for (const issue of category.issues) {
      const [most, ...others] = mostCommonFirst(listed.get(issue)!.wordings);
      issue.message = most.message;
      const adviceDiffers = adviceSpread(issue.ruleId, listed.get(issue)!.pageDetails) ?? issue.adviceDiffers;
      const finding = { ...issue, details: most.details, adviceDiffers };
      issue.advice = isNotMeasured(issue) ? (givesWay(finding) ? null : ownAdvice(finding)) : getFixSuggestion(issue.ruleId, finding);
      issue.pages = [...new Set([most, ...others].flatMap((wording) => wording.pages))];
      if (others.length > 0) issue.others = others;
      if (most.numbersVary) issue.numbersVary = true;
      issue.copies = copiesIn(issue.ruleId, issue.pages, copies);
      issue.priority = rulePriority({
        ruleId: issue.ruleId,
        categoryId: category.categoryId,
        status: isNotMeasured(issue) ? 'not-measured' : issue.status,
        affectedPages: Math.max(issue.pageCount, 1),
        measuredPages: Math.max(issue.checkedPages, 1),
        ...(issue.override && { override: issue.override }),
      });
    }
    const rank = (issue: GroupedIssue): number => reportRank({ status: isNotMeasured(issue) ? 'not-measured' : issue.status, advisory: issue.advisory });
    category.issues.sort(
      (a, b) =>
        rank(a) - rank(b) ||
        b.priority - a.priority ||
        b.pageCount - a.pageCount ||
        a.ruleId.localeCompare(b.ruleId)
    );
  }

  return categories;
}

/**
 * Render pages list with "+N more" truncation
 */
function renderPagesList(pages: string[], withHost: boolean, maxItems = 5, indent = '      ', total = pages.length): void {
  const displayPages = pages.slice(0, maxItems);

  for (const page of displayPages) {
    console.log(chalk.gray(`${indent}→ ${pageLabel(page, withHost)}`));
  }

  if (total > displayPages.length) {
    console.log(chalk.gray(`${indent}... +${total - displayPages.length} more`));
  }
}

/** Whether a value reads by itself: an address, or words. A number, a flag or JSON needs its name. */
function readsAlone(value: string): boolean {
  return /^(?:https?:)?\/\//.test(value) || (/\s/.test(value) && !/^[[{]/.test(value));
}

/**
 * Render details list with truncation
 */
function renderDetailsList(details: Array<{ key: string; value: string }>, maxItems = 5, indent = '      '): void {
  const displayDetails = details.slice(0, maxItems);

  for (const { key, value } of displayDetails) {
    // Truncate long values
    const truncated = value.length > 60 ? value.substring(0, 57) + '...' : value;
    console.log(chalk.gray(`${indent}→ ${readsAlone(value) ? '' : `${key}: `}${truncated}`));
  }

  if (details.length > maxItems) {
    console.log(chalk.gray(`${indent}... +${details.length - maxItems} more`));
  }
}

/** C0 and C1 control characters other than tab and line feed */
const CONTROL_CHARACTER = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;
const CONTROL_CHARACTERS = new RegExp(CONTROL_CHARACTER.source, 'g');

/**
 * `value` with control characters removed from every string in it.
 *
 * Messages, titles, URLs and values come from the audited site, and a page
 * can write ESC or BEL as a character reference. Printed raw, that is an
 * escape sequence the site sends to whoever reads this report: it can hide
 * lines, retitle the window or, on some terminals, write the clipboard.
 *
 * Copies only what changes, and walks the result rather than serialising it:
 * a large crawl's result is past the longest string JSON.stringify can build.
 * The walk stops at a fixed depth: this report reads a few levels down, and a
 * page's structured data can nest deep enough to overflow the stack. What lies
 * below is replaced, never passed on uncleaned.
 */
const MAX_CLEAN_DEPTH = 32;
const TOO_DEEP = '[nested too deep to show]';

function withoutControlCharacters<T>(value: T, depth = 0): T {
  if (depth > MAX_CLEAN_DEPTH) return (typeof value === 'string' || (value !== null && typeof value === 'object') ? TOO_DEEP : value) as T;
  if (typeof value === 'string') {
    return (CONTROL_CHARACTER.test(value) ? value.replace(CONTROL_CHARACTERS, '') : value) as T;
  }
  if (Array.isArray(value)) {
    let copy: unknown[] | null = null;
    value.forEach((item, index) => {
      const clean = withoutControlCharacters(item, depth + 1);
      if (clean !== item) (copy ??= [...value])[index] = clean;
    });
    return (copy ?? value) as T;
  }
  if (value !== null && typeof value === 'object') {
    let copy: Record<string, unknown> | null = null;
    for (const [key, item] of Object.entries(value)) {
      const clean = withoutControlCharacters(item, depth + 1);
      if (clean !== item) (copy ??= { ...(value as Record<string, unknown>) })[key] = clean;
    }
    return (copy ?? value) as T;
  }
  return value;
}

/**
 * Render the terminal report for an audit result
 * @param unsafeResult - The audit result to render; site text in it is cleaned first
 */
export function renderTerminalReport(unsafeResult: StoredAuditResult): void {
  const result = withoutControlCharacters(unsafeResult);
  if (!hasScore(result)) {
    console.log();
    console.log(renderSeparator(50));
    console.log(chalk.bold('SEOMATOR REPORT'));
    console.log(`${chalk.white(extractDomain(result.url))} ${chalk.gray('•')} ${chalk.gray('0 pages')}`);
    console.log(renderSeparator(50));
    console.log();
    console.log(`${chalk.bold('Health Score:')} ${chalk.yellow('none. No pages were audited.')}`);
    console.log();
    return;
  }
  const severalHosts = coversSeveralHosts(result);
  const interrupted = interruptedLine(result);
  console.log();

  // Report header
  console.log(renderSeparator(50));
  console.log(chalk.bold('SEOMATOR REPORT'));

  // URL, pages, and score in one line
  const domain = extractDomain(result.url);
  const pageInfo = result.crawledPages > 1 ? `${result.crawledPages} pages` : '1 page';
  console.log(
    `${chalk.white(domain)} ${chalk.gray('•')} ${chalk.gray(pageInfo)} ${chalk.gray('•')} ${formatScoreWithGrade(result.overallScore)}${interrupted ? chalk.yellow(' • interrupted') : ''}`
  );
  console.log(renderSeparator(50));
  console.log();

  // Health Score
  const { grade, color } = getLetterGrade(result.overallScore);
  console.log(`${chalk.bold('Health Score:')} ${color(`${result.overallScore}/100 (${grade})`)}${interrupted ? chalk.yellow(' partial') : ''}`);
  if (interrupted) {
    console.log(chalk.yellow(`  ${interrupted}`));
    console.log(chalk.yellow(`  ${PARTIAL_SCORE}`));
  }
  // A capped score above category bars in the 90s reads as a bug unless the
  // reason sits directly under the number it explains.
  if (result.scoreCap) {
    console.log(chalk.gray(`  Capped from ${result.scoreCap.uncappedScore}, the category average:`));
    for (const cap of result.scoreCap.caps) {
      console.log(chalk.gray(`  • ${cap.reason}`));
      if (cap.fix) console.log(chalk.gray(`    Fix: ${cap.fix}`));
    }
  }
  // A crawl that could not measure every page says so under the score.
  const coverage = coverageLine(result);
  if (coverage) console.log(chalk.yellow(`  ${coverage}`));
  // A staging audit scores as if live; what it waived is the launch list.
  if (result.waivedCaps) {
    console.log(chalk.gray('  Waived for staging, would cap the score in production:'));
    for (const cap of result.waivedCaps) {
      console.log(chalk.gray(`  • ${cap.reason} (cap ${cap.ceiling})`));
      if (cap.fix) console.log(chalk.gray(`    Fix: ${cap.fix}`));
    }
  }
  console.log();

  // Category Breakdown
  console.log(chalk.bold('Category Breakdown:'));
  console.log(chalk.gray('-'.repeat(50)));

  // Sort categories by score (worst first for priority)
  // and those without a score last
  const order = (c: AuditResult['categoryResults'][number]) => (hasCategoryScore(c) ? c.score : Infinity);
  const sortedCategories = [...result.categoryResults].sort((a, b) => (order(a) === order(b) ? 0 : order(a) - order(b)));

  for (const categoryResult of sortedCategories) {
    const category = getCategoryById(categoryResult.categoryId);
    const categoryName = category?.name ?? categoryResult.categoryId;
    const scored = hasCategoryScore(categoryResult);
    const scoreColor = getScoreColor(scored ? categoryResult.score : null);
    const bar = renderCompactBar(categoryResult.score);

    // Category name and progress bar
    console.log(
      `${categoryName.padEnd(20)} ${scoreColor(bar)} ${scoreColor(scored ? `${categoryResult.score}%` : 'not measured')}`
    );

    // Pass/warn/fail counts on second line
    const passStr = chalk.green(`Passed: ${categoryResult.passCount}`);
    const warnStr = categoryResult.warnCount > 0
      ? chalk.yellow(` | Warnings: ${categoryResult.warnCount}`)
      : '';
    const failStr = categoryResult.failCount > 0
      ? chalk.red(` | Failed: ${categoryResult.failCount}`)
      : '';
    const notMeasured = categoryResult.notMeasuredCount ?? 0;
    const skipStr = notMeasured > 0
      ? chalk.gray(` | Not measured: ${notMeasured}`)
      : '';
    console.log(`  ${passStr}${warnStr}${failStr}${skipStr}`);
  }

  console.log();

  // Calculate totals
  const totalPassed = result.categoryResults.reduce((sum, cat) => sum + cat.passCount, 0);
  const totalWarnings = result.categoryResults.reduce((sum, cat) => sum + cat.warnCount, 0);
  const totalFailures = result.categoryResults.reduce((sum, cat) => sum + cat.failCount, 0);
  const totalNotMeasured = result.categoryResults.reduce(
    (sum, cat) => sum + (cat.notMeasuredCount ?? 0),
    0
  );

  const totalSkipStr = totalNotMeasured > 0 ? `, ${totalNotMeasured} not measured` : '';
  // The issues below list what advisory rules found; the totals do not count it
  const advisory = advisoryFindings(result.categoryResults);
  const advisoryStr = (failed: string): string =>
    [advisory.failed > 0 && `${advisory.failed} ${failed}`, advisory.warned > 0 && counted(advisory.warned, 'warning')].filter(Boolean).join(', ');
  const totalAdvisoryStr = advisoryStr(advisory.failed === 1 ? 'error' : 'errors');
  console.log(
    chalk.gray(
      `Total: ${totalPassed} passed, ${totalWarnings} warnings, ${totalFailures} errors${totalSkipStr}${totalAdvisoryStr && `; advisory, not scored: ${totalAdvisoryStr}`}`
    )
  );
  console.log();

  // Grouped Issues
  const groupedIssues = groupIssuesByCategory(result);

  if (groupedIssues.length > 0) {
    console.log(chalk.bold('ISSUES'));
    console.log();

    for (const categoryIssues of groupedIssues) {
      // Category header with counts
      const errorPart = categoryIssues.errorCount > 0
        ? chalk.red(`${categoryIssues.errorCount} errors`)
        : '';
      const warningPart = categoryIssues.warningCount > 0
        ? chalk.yellow(`${categoryIssues.warningCount} warnings`)
        : '';
      const notMeasuredPart = categoryIssues.notMeasuredCount > 0
        ? chalk.gray(`${categoryIssues.notMeasuredCount} not measured`)
        : '';
      const advisoryPart = categoryIssues.advisoryCount > 0
        ? chalk.gray(`${categoryIssues.advisoryCount} advisory`)
        : '';
      const header = [errorPart, warningPart, advisoryPart, notMeasuredPart].filter(Boolean).join(', ');

      console.log(chalk.bold(`${categoryIssues.categoryName}`) + chalk.gray(` (${header})`));

      for (const issue of categoryIssues.issues) {
        const waits = waitingPages(result, issue.ruleId);
        // Issue type indicator
        const typeLabel = issue.status === 'fail'
          ? chalk.red('(error)')
          : isNotMeasured(issue)
            ? chalk.gray(`(not measured${waits ? `: ${WAITING.label}` : issue.reason ? `: ${notMeasuredReason(issue.reason).label}` : ''})`)
            : chalk.yellow('(warning)');

        // Rule ID and name, and where the config moved it
        const overrideLabel = issue.override ? chalk.gray(` [priority: ${issue.override} · seomator.toml]`) : '';
        const advisoryLabel = issue.advisory && !isNotMeasured(issue) ? chalk.gray(' [advisory: not scored]') : '';
        console.log(`  ${chalk.gray(issue.ruleId)} ${issue.ruleName} ${typeLabel}${advisoryLabel}${overrideLabel}`);

        // Status icon and message. Three states, not two: a check that took no
        // reading was drawn with the same yellow warning triangle as a real
        // warning, one line under a label reading "(not measured)".
        const icon = issue.status === 'fail'
          ? chalk.red('✗')
          : isNotMeasured(issue)
            ? chalk.gray('–')
            : chalk.yellow('⚠');
        const everywhere = isNotMeasured(issue) ? null : siteWideKind({ ruleId: issue.ruleId, affectedPages: issue.pageCount, measuredPages: issue.checkedPages });
        const pageCount = issue.pageCount > 1 ? ` (${issue.pageCount} pages${issue.split ? `: ${issue.split.failed} failed, ${issue.split.warned} with a warning` : ''})${everywhere ? `, ${SITE_WIDE_LABEL[everywhere]}` : ''}` : '';
        console.log(`    ${icon} ${issue.ruleId}: ${issue.message}${chalk.gray(`${pageCount}${wordingNote(issue.pageCount, issue.others, issue.numbersVary)}${issue.copies ? `, ${copiesNote(issue.copies)}` : ''}${waits ? `; ${waits} yet` : ''}`)}`);

        // Show affected pages
        if (issue.pages.length > 0) {
          const elsewhere = (issue.others ?? []).reduce((sum, wording) => sum + wording.pageCount, 0);
          const own = issue.pageCount - elsewhere;
          renderPagesList(issue.pages.slice(0, own), severalHosts, 5, '      ', own);
        }
        // Each page with a message of its own keeps it: a line for each wording
        for (const wording of issue.others ?? []) {
          const named = wording.pages.slice(0, 5).map((page) => pageLabel(page, severalHosts));
          const more = wording.pageCount > named.length && named.length > 0 ? ` (+${wording.pageCount - named.length} more)` : '';
          console.log(chalk.gray(`      → ${named.length > 0 ? `${named.join(', ')}${more}: ` : ''}${wording.message}`));
        }

        // Which images: one line each, those of the first pages first
        if (issue.images.size > 0) {
          const names = [...issue.images];
          console.log(chalk.gray('      Images:'));
          for (const name of names.slice(0, NAMED_IMAGES)) console.log(chalk.gray(`        ${name}`));
          if (names.length > NAMED_IMAGES) console.log(chalk.gray(`        ... +${names.length - NAMED_IMAGES} more`));
        }
        if (issue.advice) console.log(`      How to fix: ${issue.advice}`);

        // Show other details
        if (issue.details.length > 0 && issue.pages.length === 0) {
          renderDetailsList(issue.details, 5, '      ');
        }
      }
      console.log();
    }
  }

  // Findings `[rules.override]` hid. Listed, not dropped: a reader should be
  // able to see what the config chose not to show them.
  const brokenExternal = brokenExternalSection(result);
  if (brokenExternal) {
    console.log(chalk.bold(`BROKEN EXTERNAL LINKS (${brokenExternal.targets.length + brokenExternal.moreTargets})`));
    for (const target of brokenExternal.targets) {
      console.log(`  ${chalk.yellow(target.reason)}  ${target.url}`);
      renderPagesList(target.pages, severalHosts, target.pages.length);
      if (target.morePages > 0) console.log(chalk.gray(`      ... +${target.morePages} more`));
    }
    if (brokenExternal.moreTargets > 0) console.log(chalk.gray(`  ... +${brokenExternal.moreTargets} more`));
    if (brokenExternal.aside) console.log(chalk.gray(`  ${brokenExternal.aside}`));
    console.log();
  }

  // The team's own checks: shown, never scored
  const custom = customResults(result);
  if (custom) {
    const icon = { pass: chalk.green('✓'), warn: chalk.yellow('!'), fail: chalk.red('✗'), stopped: chalk.yellow('…'), unchecked: chalk.gray('-') };
    console.log(chalk.bold('CUSTOM CHECKS') + chalk.gray(' (not scored)'));
    for (const row of customSearchRows(custom)) {
      console.log(`  ${icon[row.outcome]} ${row.name}: ${chalk.gray(row.summary)}`);
      renderPagesList(row.failingPages, severalHosts, 3);
    }
    for (const extraction of custom.extractions) {
      console.log(`  ${chalk.cyan('⇢')} ${extraction.name}: ${chalk.gray(`values from ${extraction.pages.length} page${extraction.pages.length === 1 ? '' : 's'}`)}`);
      for (const page of extraction.pages.slice(0, 3)) {
        const more = page.values.length - 3;
        console.log(chalk.gray(`      ${page.values.slice(0, 3).join(', ')}${more > 0 ? ` (+${more} more)` : ''}`));
      }
      if (extraction.pages.length > 3) console.log(chalk.gray(`      ... +${extraction.pages.length - 3} more pages; every value is in the JSON report`));
    }
    console.log();
  }

  // A metric, not a finding: which pages the site's own links favour
  const linkSummary = result.extras?.linkScoreSummary as LinkScoreSummary | undefined;
  if (linkSummary && linkSummary.pages > 1) {
    console.log(chalk.bold('LINK SCORE') + chalk.gray(' (internal links, 0-100; changes no score)'));
    console.log(chalk.gray('  Best linked'));
    for (const page of linkSummary.top) console.log(`    ${page.score.toFixed(1).padStart(5)}  ${pageLabel(page.url, severalHosts)}`);
    if (linkSummary.lowestIndexable.length > 0) {
      console.log(chalk.gray('  Weakest indexable pages'));
      for (const page of linkSummary.lowestIndexable) console.log(`    ${page.score.toFixed(1).padStart(5)}  ${pageLabel(page.url, severalHosts)}`);
    }
    console.log();
  }

  const ignored = collectIgnoredFindings(result);
  if (ignored.length > 0) {
    console.log(chalk.gray(`Ignored by config (${ignored.length}): ${ignored.map((i) => i.ruleId).join(', ')}`));
    console.log();
  }

  // Why checks took no reading, each check counted once per reason. The checks
  // themselves are listed under their categories above.
  const groups = notMeasuredGroups(result);
  if (groups.length > 0) {
    console.log(chalk.bold('NOT MEASURED') + chalk.gray(' (no effect on the score)'));
    for (const { label, action, checks } of groups) {
      console.log(chalk.gray(`  ${label}: ${checks.length} check${checks.length === 1 ? '' : 's'}${action ? `; ${action}` : ''}`));
    }
    console.log();
  }

  if (result.interrupted && result.interrupted.skippedRules.length > 0) {
    const { skippedRules, rulesAsked } = result.interrupted;
    console.log(chalk.bold(`DID NOT RUN${rulesAsked === null ? '' : ` (${skippedRules.length})`}`) + chalk.gray(' (the crawl was interrupted)'));
    if (result.interrupted.skippedRulesNote) console.log(chalk.gray(`  ${result.interrupted.skippedRulesNote}`));
    for (const ruleId of skippedRules) console.log(`  ${chalk.gray(ruleId)} ${displayNameFor(ruleId)}`);
    console.log();
  }

  const waiting = result.interrupted?.waitingRules ?? [];
  if (waiting.length > 0) {
    console.log(chalk.bold(`${WAITING_TITLE.toUpperCase()} (${waiting.length})`));
    console.log(chalk.gray(`  ${WAITING_NOTE}`));
    for (const { ruleId } of waiting) console.log(`  ${chalk.gray(ruleId)} ${displayNameFor(ruleId)}: ${waitingPages(result, ruleId)}`);
    console.log();
  }

  // Summary footer. Carries the not-measured count too: without it the closing
  // line read "217 passed • 34 warnings • 24 failed" for a 332-rule audit, and
  // the 57 checks that never ran simply vanished from the last thing the user
  // sees. The HTML report has always shown all four numbers.
  console.log(renderSeparator(50));
  console.log(
    `${chalk.green(`${totalPassed} passed`)} ${chalk.gray('•')} ` +
    `${chalk.yellow(`${totalWarnings} warnings`)} ${chalk.gray('•')} ` +
    `${chalk.red(`${totalFailures} failed`)}` +
    (totalNotMeasured > 0
      ? ` ${chalk.gray('•')} ${chalk.gray(`${totalNotMeasured} not measured`)}`
      : '') +
    (totalAdvisoryStr ? ` ${chalk.gray('•')} ${chalk.gray(`advisory, not scored: ${advisoryStr('failed')}`)}` : '') +
    (interrupted ? ` ${chalk.gray('•')} ${chalk.yellow(`interrupted, ${result.interrupted!.rulesAsked === null ? 'the checks that need the whole site' : result.interrupted!.skippedRules.length} did not run`)}` : '')
  );
  console.log(renderSeparator(50));
  console.log();
}

/**
 * The site a URL is of: its host, and its port when it has one of its own
 */
function extractDomain(url: string): string {
  try {
    const parsed = new URL(url.startsWith('http') ? url : `https://${url}`);
    return parsed.host;
  } catch {
    return url;
  }
}
