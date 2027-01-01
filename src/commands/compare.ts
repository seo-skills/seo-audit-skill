import chalk from 'chalk';
import { emitCommandError } from './machine-error.js';
import { createTable } from './table.js';
import { getAuditsDatabase, closeAuditsDatabase } from '../storage/index.js';
import { auditCommand } from '../storage/run-journal.js';
import { findSite, openedInstead, likelyUrl, otherPorts, type FoundSite } from '../storage/site.js';
import { didYouMean } from '../config/suggest.js';
import { chooseBaseline, isCrawl, previousOfAnyKind, coverDifferently } from '../storage/audits-db/audit-kinds.js';
import { ruleIdsOf } from '../storage/audits-db/rule-history.js';
import { hasMaterialDifference, settingsLead } from '../storage/audits-db/run-profile.js';
import { describeScoringModelChange, scoringModelChanges, scoringModelDiffers } from '../storage/audits-db/scoring-model.js';
import { CHANGE_KINDS, isChangeKind, sameHtmlWords, type ChangeKind } from '../storage/audits-db/crawl-diff-model.js';
import { getSiteRuleHistory } from '../dashboard/site-views.js';
import { PageQueryError } from '../storage/audits-db/page-explorer-model.js';
import { endedWithoutPages } from '../dashboard/queries.js';
import { COVERAGE_RULES, FOLLOWED_LINKS } from '../audit/coverage-rules.js';
import { compareChangedPages, compareChanges, comparePage, compareStored, newlyBrokenOf, pairOf, sharedPagesOf } from '../dashboard/comparison.js';
import { sharesMinute } from '../shared/shared-minute.js';
import type { CategoryDelta, HydratedAudit } from '../storage/types.js';
import type { RuleChange } from '../storage/index.js';
import type { ComparisonNotice } from '../dashboard/contract.js';
import { printHistory } from './site-views.js';
import { printIssues, printPage, printPages, printSite, printSiteFindings, type RulePages } from './compare-pages.js';
import { counted } from '../rules/count.js';

const isMeasuredInBoth = ({ measured }: CategoryDelta): boolean => measured === undefined || (measured.previous && measured.current);

export interface CompareOptions {
  /** Compare against this audit id instead of the previous run */
  against?: string;
  /** The earlier audit: the same as `against` */
  from?: string;
  /** The later audit, instead of the site's latest */
  to?: string;
  /** Compare an audit that was interrupted, and say so */
  allowPartial?: boolean;
  /** Only pages with one of these kinds of change, comma-separated */
  changed?: string;
  /** Only pages one of these rules (comma-separated) has an issue on, in either audit; with `trend`, their history */
  rule?: string;
  /** Everything that changed on this one page */
  page?: string;
  /** Most pages listed; with `json`, all unless given */
  limit?: string;
  /** Show the score history for the domain instead of a two-run diff */
  trend: boolean;
  /** With `trend`: every check that had an issue, instead of the score */
  issues?: boolean;
  /** Emit JSON rather than a table */
  json: boolean;
  /** Exit non-zero when the score dropped or new failures appeared */
  failOnRegression: boolean;
  /** Exit non-zero when an issue appeared on any page */
  failOnNewIssues?: boolean;
}

/** Pages listed in the terminal unless `--limit` says otherwise */
const LISTED_PAGES = 20;

/** Colour a delta by direction, with an explicit sign */
function formatDelta(delta: number): string {
  if (delta > 0) return chalk.green(`+${delta}`);
  if (delta < 0) return chalk.red(`${delta}`);
  return chalk.dim('0');
}

/** Glyph for a rule's current status */
function statusGlyph(status: RuleChange['to']): string {
  if (status === 'fail') return chalk.red('✗');
  if (status === 'warn') return chalk.yellow('⚠');
  return chalk.green('✓');
}

/** "on 3 of 12 pages" for crawl audits, empty for single-page ones */
function pageCount(change: RuleChange): string {
  if (change.totalPages <= 1) return '';
  return `on ${change.affectedPages} of ${change.totalPages} pages`;
}

/** Beside a rule that changed status: on how many pages the HTML is the same and only the measurement changed */
function measuredWords({ pages }: RuleChange): string {
  const words = pages && sameHtmlWords(pages);
  return words ? `; ${words} whose HTML is the same: the measurement changed, not the page` : '';
}

/** A short arrow showing which way a score moved */
function trendGlyph(delta: number): string {
  if (delta > 0) return chalk.green('▲');
  if (delta < 0) return chalk.red('▼');
  return chalk.dim('=');
}

/** A change between two crawls of very different size: how much was read moved it too, so no colour, and why */
function apartDelta(delta: number, pages: number): string {
  return chalk.dim(`${delta > 0 ? '▲ +' : delta < 0 ? '▼ ' : '= '}${delta}, against a crawl of ${counted(pages, 'page')}`);
}

/**
 * Render an audit timestamp in the reader's own timezone.
 *
 * `toISOString()` renders UTC, and printed bare it reads as local time: an
 * audit run at 18:04 in UTC+3 came out as "15:04", three hours before the
 * command that produced it. Every other surface — `report --list`, the HTML
 * report, the Markdown report — uses local time, so this was the one clock in
 * the CLI that disagreed with the rest.
 *
 * @param date - The instant to render
 * @param shown - The other audits printed with it: one that shares its minute
 *   with another shows its seconds too, and the rest of the column is padded
 * @returns 'YYYY-MM-DD HH:MM' in local time
 */
export function formatDate(date: Date, shown: readonly Date[] = []): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const text =
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (sharesMinute(date, shown)) return `${text}:${pad(date.getSeconds())}`;
  return shown.some((one) => sharesMinute(one, shown)) ? text.padEnd(text.length + 3) : text;
}


function printNotice(notice: ComparisonNotice, paint: (text: string) => string): void {
  console.log(paint(`  ${notice.message}`));
  if (notice.instead) console.log(`    ${notice.instead.command}`);
}

/** What to do about a site with no audits */
const noAuditsHint = (site: FoundSite, target: string): string => otherPorts(site) ?? `Run: ${auditCommand(target.includes('://') ? target : likelyUrl(site.domain))}`;

/** Print the score history for a site */
function renderTrend(site: FoundSite, target: string, json: boolean): number {
  const { domain } = site;
  const db = getAuditsDatabase();
  const trend = db.getScoreTrend(domain, 20);

  if (trend.length === 0) {
    // A failure, not a low score: exit 2, and keep --json output parseable.
    emitCommandError({
      json,
      code: 'no-audits',
      message: `No stored audits for ${domain}.`,
      hint: noAuditsHint(site, target),
      exitCode: 2,
    });
    return 2;
  }

  // A score that moved because the scoring model changed is not a score that
  // moved because the site changed, so each change of model is marked.
  const changes = scoringModelChanges(trend);

  if (json) {
    const scoringModelChangesJson = changes.map((change) => ({
      auditId: trend[change.index]!.auditId,
      date: trend[change.index]!.date,
      previous: change.previous,
      current: change.current,
    }));
    console.log(JSON.stringify({ domain, trend, scoringModelChanges: scoringModelChangesJson }, null, 2));
    return 0;
  }

  console.log();
  console.log(chalk.bold(`Score history — ${domain}`));
  console.log();

  const changeAt = new Map(changes.map((change) => [change.index, change]));
  const dates = trend.map((point) => point.date);
  trend.forEach((point, index) => {
    const change = changeAt.get(index);
    if (change) {
      console.log(
        chalk.yellow(
          `  ── scoring model ${describeScoringModelChange(change)}: scores above and below this line are not comparable`
        )
      );
    }
    // Against the audit Compare would take. No delta across a change of model: that difference is the model's
    const { baseline } = chooseBaseline(
      trend.slice(0, index).reverse().filter(({ crawl }) => crawl === point.crawl),
      ({ pagesAudited }) => pagesAudited,
      point.pagesAudited
    );
    const delta = baseline === null || scoringModelDiffers(baseline.scoringVersion, point.scoringVersion) ? null : point.score - baseline.score;
    const apart = baseline !== null && coverDifferently(baseline.pagesAudited, point.pagesAudited);
    const bar = '█'.repeat(Math.max(1, Math.round(point.score / 4)));
    const scoreColor = point.score >= 80 ? chalk.green : point.score >= 60 ? chalk.yellow : chalk.red;
    console.log(
      `  ${chalk.dim(formatDate(point.date, dates))}  ${scoreColor(String(point.score).padStart(3))}  ` +
        `${scoreColor(bar.padEnd(25))}  ${chalk.dim(point.crawl ? `crawl, ${counted(point.pagesAudited, 'page')}` : 'one page')}${delta === null ? '' : apart ? `  ${apartDelta(delta, baseline!.pagesAudited)}` : `  ${trendGlyph(delta)} ${formatDelta(delta)}`}`
    );
  });
  console.log();
  return 0;
}

/** Audits in a history of checks */
const HISTORY_AUDITS = 20;

/** Print on how many pages one check, or every check with an issue, had it in each audit */
function renderIssueTrend(site: FoundSite, target: string, options: CompareOptions): number {
  const { domain } = site;
  const { json } = options;
  const refuse = (code: string, message: string, hint?: string) => {
    emitCommandError({ json, code, message, ...(hint && { hint }), exitCode: 2 });
    return 2;
  };
  try {
    const ruleIds = rulesAsked(options);
    const one = ruleIds.length > 0;
    const history = getSiteRuleHistory(getAuditsDatabase(), domain, { ruleIds, affected: !one, limit: HISTORY_AUDITS });
    if (!history) return refuse('no-audits', `No stored audits for ${domain}.`, noAuditsHint(site, target));
    if (json) console.log(JSON.stringify(history, null, 2));
    else printHistory(history, { one }, formatDate);
    return 0;
  } catch (error) {
    if (error instanceof PageQueryError) return refuse('invalid-option', error.message, error.hint);
    throw error;
  }
}

/** What is wrong with the request itself, or the two audits it means */
type Failure = { code: string; message: string; hint?: string };

/** The checks `--rule` names, each once */
const rulesAsked = ({ rule }: Pick<CompareOptions, 'rule'>): string[] => [...new Set((rule ?? '').split(',').map((id) => id.trim()).filter(Boolean))];

/** The filters `--changed`, `--rule` and `--limit` ask for */
function pageFilters(options: CompareOptions): { kinds?: ChangeKind[]; ruleId?: string; ruleIds?: string[]; limit?: number } | Failure {
  const kinds = (options.changed ?? '').split(',').map((kind) => kind.trim()).filter(Boolean);
  const unknown = kinds.find((kind) => !isChangeKind(kind));
  if (unknown !== undefined) {
    return { code: 'invalid-option', message: `"${unknown}" is not a kind of change.`, hint: `One or more of: ${CHANGE_KINDS.map(({ kind }) => kind).join(', ')}` };
  }
  const rules = rulesAsked(options);
  if (options.rule && rules.length === 0) return { code: 'invalid-option', message: '--rule needs the id of a check.', hint: 'seomator explain lists every check by its id.' };
  const limit = options.limit === undefined ? undefined : /^\d+$/.test(options.limit.trim()) ? Number(options.limit) : NaN;
  if (Number.isNaN(limit)) {
    return { code: 'invalid-option', message: `--limit must be a whole number, not "${options.limit}".` };
  }
  return {
    ...(kinds.length > 0 && { kinds: kinds as ChangeKind[] }),
    ...(rules.length === 1 && { ruleId: rules[0]! }),
    ...(rules.length > 1 && { ruleIds: rules }),
    ...(limit !== undefined && { limit }),
  };
}

/** The two audits to compare: the ones named, else the site's latest and the one `pairOf` takes */
function chooseAudits(target: string | undefined, options: CompareOptions): { current: HydratedAudit; previous: HydratedAudit } | Failure {
  const db = getAuditsDatabase();
  const notFound = (id: string): Failure => ({ code: 'audit-not-found', message: `Audit not found: ${id}`, hint: 'List what is stored with: seomator report --list' });
  const from = options.from ?? options.against;
  if (options.from && options.against && options.from !== options.against) {
    return { code: 'invalid-option', message: '--from and --against name the same thing, the earlier audit. Give one of them.' };
  }

  let current: HydratedAudit | null;
  let domain: string;
  if (options.to) {
    current = db.getAudit(options.to);
    if (!current) return notFound(options.to);
    domain = current.domain;
    const asked = target && findSite(db, target).domain;
    // A host named without a port may mean any of its ports: the audit says which
    if (asked && asked !== domain && !(!/:\d+$/.test(asked) && domain.startsWith(`${asked}:`))) {
      return { code: 'other-site', message: `Audit ${options.to} is of ${domain}, not ${asked}.`, hint: `seomator report --list shows the audits of each site` };
    }
  } else {
    const site = findSite(db, target!);
    domain = site.domain;
    current = db.getLatestAudit(domain);
    if (!current) {
      return { code: 'no-audits', message: `No stored audits for ${domain}.`, hint: noAuditsHint(site, target!) };
    }
    const instead = openedInstead(site);
    if (instead) console.error(chalk.dim(instead));
  }

  const previous = from ? db.getAudit(from) : (pairOf(db, current.auditId)?.previous ?? null);
  if (!previous) {
    if (from) return notFound(from);
    // Another kind is never picked: one page's score next to a site's reads as a jump. It can be named
    const other = previousOfAnyKind(db.getDb(), current.id);
    if (other !== null) {
      return {
        code: 'nothing-to-compare',
        message: `Nothing to compare yet: ${current.auditId} is ${isCrawl(current) ? 'a crawl' : 'an audit of one page'}, and no earlier audit of ${domain} is one.`,
        hint: `seomator compare --from ${db.getAuditById(other)!.auditId} --to ${current.auditId}${options.failOnRegression ? ' --fail-on-regression' : ''}${options.failOnNewIssues ? ' --fail-on-new-issues' : ''}`,
      };
    }
    return options.to
      ? { code: 'nothing-to-compare', message: `${current.auditId} is the first stored audit of ${domain}.`, hint: 'Name the audit to compare it with: --from <auditId>' }
      : {
          code: 'nothing-to-compare',
          message: `Only one stored audit for ${domain}, so there is nothing to compare against.`,
          hint: `Run another: ${auditCommand(current.startUrl)}`,
        };
  }
  // Half a crawl next to a whole one reads as a site that lost half its pages.
  // `--against` always took any audit, so it still does, under a notice.
  const partial = [previous, current].find((audit) => audit.status !== 'completed');
  if (partial && !options.allowPartial && !(options.against && partial === previous)) {
    const state = partial.status === 'running' ? 'is still running' : partial.status === 'interrupted' ? 'was interrupted' : 'failed';
    return {
      code: 'audit-not-complete',
      message: endedWithoutPages(partial) ? `Audit ${partial.auditId} ${state} before any page was audited, so it has nothing to compare.` : `Audit ${partial.auditId} ${state} after ${counted(partial.pagesAudited, 'page')}, so it covers part of the site only.`,
      hint: 'Compare a completed audit, or pass --allow-partial to compare what it has',
    };
  }
  return { current, previous };
}

/**
 * Compare two audits of the same site.
 *
 * With no ids, compares the latest audit against the one of its kind before it, which is
 * the question people actually ask: did this deploy make things worse?
 */
export async function runCompare(
  target: string | undefined,
  options: CompareOptions
): Promise<void> {
  const refuse = (failure: Failure) => emitCommandError({ json: options.json === true, exitCode: 2, ...failure });
  if (!target && !options.to) {
    refuse({ code: 'no-target', message: 'Specify a domain or URL to compare.', hint: 'seomator compare example.com' });
    return;
  }

  try {
    if (options.trend) {
      if (!target) {
        refuse({ code: 'no-target', message: 'Specify a domain to show the score history of.', hint: 'seomator compare example.com --trend' });
        return;
      }
      // Returning rather than exiting lets stdout drain and lets the finally
      // below actually close the database — process.exit() skips finally.
      const site = findSite(getAuditsDatabase(), target);
      const instead = openedInstead(site);
      if (instead) console.error(chalk.dim(instead));
      process.exitCode = options.rule || options.issues ? renderIssueTrend(site, target, options) : renderTrend(site, target, options.json);
      return;
    }

    const filters = pageFilters(options);
    if ('code' in filters) return refuse(filters);
    const chosen = chooseAudits(target, options);
    if ('code' in chosen) return refuse(chosen);
    const { current, previous } = chosen;
    const domain = current.domain;
    const named = options.from ?? options.against;

    // Reads only: a comparison is computed on demand here and stored once,
    // by the save path, when the audit is written.
    const db = getAuditsDatabase();
    const asked = rulesAsked(options);
    if (asked.length > 0) {
      const known = ruleIdsOf(db.getDb(), [previous.id, current.id]);
      const unknown = asked.filter((ruleId) => !known.includes(ruleId));
      if (unknown.length > 0) {
        return refuse({
          code: 'invalid-option',
          message: unknown.map((ruleId) => `Neither audit ran a check "${ruleId}".${didYouMean(ruleId, known)}`).join(' '),
          hint: 'seomator explain lists every check by its id.',
        });
      }
    }
    const comparison = compareStored(db, current.auditId, named ? previous.auditId : undefined)!;
    const { regressed, improved, added, removed } = comparison.rules;
    const { scoreDelta, engineChanged, notices, runDifferences: profileDifferences } = comparison;

    if (options.page !== undefined) {
      const page = comparePage(db, current.auditId, previous.auditId, options.page);
      if (!page) {
        return refuse({
          code: 'page-not-found',
          message: `Neither audit has the page ${options.page}.`,
          hint: 'Give the full URL as crawled. seomator compare lists the pages that changed',
        });
      }
      if (options.json) {
        console.log(JSON.stringify({ domain, current: { auditId: current.auditId }, previous: { auditId: previous.auditId }, notices, page }, null, 2));
      } else {
        for (const notice of notices) printNotice(notice, chalk.yellow);
        printPage(page, comparison);
      }
      process.exitCode = 0;
      return;
    }

    const changes = compareChanges(db, current.auditId, previous.auditId, { sitemapUrls: options.json ? Infinity : 5 })!;
    const limit = filters.limit ?? (options.json ? -1 : LISTED_PAGES);
    const listed = compareChangedPages(db, current.auditId, previous.auditId, { ...filters, limit })!;
    // Several rules: each with its own counts and pages, beside the pages of any of them
    const byRule = (filters.ruleIds ?? []).map((ruleId): RulePages => ({
      ruleId,
      issue: changes.issues.find((rule) => rule.ruleId === ruleId) ?? null,
      ...compareChangedPages(db, current.auditId, previous.auditId, { ...(filters.kinds && { kinds: filters.kinds }), ruleId, limit })!,
    }));

    if (options.json) {
      console.log(
        JSON.stringify(
          {
            domain,
            current: { auditId: current.auditId, score: comparison.current.overallScore, date: current.startedAt },
            previous: { auditId: previous.auditId, score: comparison.previous.overallScore, date: previous.startedAt },
            scoreDelta,
            ...(comparison.gainNotFixed && { gainNotFixed: true }),
            engineChanged,
            comparable: comparison.comparable,
            runDifferences: profileDifferences,
            engineVersions: {
              current: current.engineVersion,
              previous: previous.engineVersion,
            },
            categoryDeltas: comparison.categoryDeltas,
            regressed,
            improved,
            added,
            removed,
            notices,
            // The same objects the dashboard's compare routes and the desktop
            // app's handlers answer with
            changes,
            pages: listed,
            ...(byRule.length > 0 && { byRule }),
          },
          null,
          2
        )
      );
    } else {
      console.log();
      console.log(chalk.bold(`Comparing ${domain}`));
      console.log(
        chalk.dim(
          `  previous  ${previous.auditId}  ${formatDate(previous.startedAt, [current.startedAt])}  score ${comparison.previous.overallScore ?? 'none (no pages were audited)'}`
        )
      );
      console.log(
        chalk.dim(
          `  current   ${current.auditId}  ${formatDate(current.startedAt, [previous.startedAt])}  score ${comparison.current.overallScore ?? 'none (no pages were audited)'}`
        )
      );
      console.log();
      const apart = notices.some(({ code }) => code === 'different-coverage');
      console.log(
        scoreDelta === null
          ? `  Overall  not comparable: no pages were audited in ${comparison.previous.overallScore === null && comparison.current.overallScore === null ? 'either' : 'one of the two'}`
          : `  Overall  ${previous.overallScore} → ${current.overallScore}  ${apart ? apartDelta(scoreDelta, comparison.previous.pagesAudited) : comparison.gainNotFixed ? chalk.dim(`+${scoreDelta} (nothing was fixed)`) : `${trendGlyph(scoreDelta)} ${formatDelta(scoreDelta)}`}`
      );
      if (engineChanged) {
        console.log(
          chalk.yellow(
            `  Engine changed: ${previous.engineVersion} → ${current.engineVersion}. Some differences may come from rule updates rather than the site.`
          )
        );
      }
      if (profileDifferences.length > 0) {
        const material = hasMaterialDifference(profileDifferences);
        const lead = material
          ? '  These audits were not measured the same way, so this diff is not a like-for-like comparison:'
          : `  ${settingsLead(previous.pagesAudited, current.pagesAudited)}:`;
        console.log(material ? chalk.yellow(lead) : chalk.dim(lead));
        for (const difference of profileDifferences) {
          console.log(
            (material ? chalk.yellow : chalk.dim)(
              `    ${difference.option}: ${difference.previous} → ${difference.current}`
            )
          );
        }
      }
      for (const notice of notices) printNotice(notice, notice.material || notice.code === 'different-coverage' || notice.code === 'passed-over' || notice.code === 'measurement-changed' || notice.code === 'no-page-now' ? chalk.yellow : chalk.dim);
      console.log();

      const moved = comparison.categoryDeltas.filter((d) => d.delta !== 0 || d.measured?.previous !== d.measured?.current);
      if (moved.length > 0) {
        const table = createTable({
          head: ['Category', 'Before', 'After', 'Change'],
          colWidths: [24, 14, 14, 10],
          style: { head: ['dim'] },
        });
        // A category one of the two has no score for did not move: last, and without a number
        const points = (d: CategoryDelta) => (isMeasuredInBoth(d) ? d.delta : Infinity);
        for (const delta of moved.sort((a, b) => (points(a) === points(b) ? 0 : points(a) - points(b)))) {
          table.push([
            delta.categoryName,
            delta.measured?.previous === false ? 'not measured' : String(delta.previousScore),
            delta.measured?.current === false ? 'not measured' : String(delta.currentScore),
            !isMeasuredInBoth(delta) ? chalk.dim('-') : apart || delta.gainNotFixed ? chalk.dim(`${delta.delta > 0 ? '+' : ''}${delta.delta}${delta.gainNotFixed ? '*' : ''}`) : formatDelta(delta.delta),
          ]);
        }
        console.log(table.toString());
        if (moved.some(({ gainNotFixed }) => gainNotFixed)) console.log(chalk.dim('  * Nothing of it was fixed: pages with its issues now answer with an error, redirect or show no page.'));
        console.log();
      } else {
        console.log(chalk.dim(scoreDelta === null ? '  No category scores to compare.' : '  No category scores changed.'));
        console.log();
      }

      if (regressed.length > 0) {
        console.log(chalk.red.bold(`  Regressed (${regressed.length})`));
        for (const change of regressed.slice(0, 15)) {
          console.log(
            `    ${chalk.red('✗')} ${chalk.bold(change.ruleId)} ${chalk.dim(`${change.from} → ${change.to}${measuredWords(change)}`)}`
          );
          console.log(`      ${chalk.dim(change.message.slice(0, 100))}`);
        }
        if (regressed.length > 15) {
          console.log(chalk.dim(`    …and ${regressed.length - 15} more`));
        }
        console.log();
      }

      const fixed = improved.filter((change) => change.fixed !== false);
      if (fixed.length > 0) {
        console.log(chalk.green.bold(`  Improved (${fixed.length})`));
        for (const change of fixed.slice(0, 10)) {
          console.log(
            `    ${chalk.green('✓')} ${chalk.bold(change.ruleId)} ${chalk.dim(`${change.from} → ${change.to}${measuredWords(change)}`)}`
          );
        }
        if (fixed.length > 10) {
          console.log(chalk.dim(`    …and ${fixed.length - 10} more`));
        }
        console.log();
      }

      // The worst status is better because the pages that had it are gone, were
      // not crawled or were not measured: nothing was fixed, so nothing is green
      const unseen = improved.filter((change) => change.fixed === false);
      if (unseen.length > 0) {
        console.log(chalk.bold(`  Not seen this time, not fixed (${unseen.length})`));
        for (const change of unseen.slice(0, 10)) {
          console.log(`    ${chalk.dim('·')} ${chalk.bold(change.ruleId)} ${chalk.dim(`was ${change.from}, on URLs that now redirect, answer an error or show no page, or were not crawled or not measured`)}`);
        }
        if (unseen.length > 10) {
          console.log(chalk.dim(`    …and ${unseen.length - 10} more`));
        }
        console.log();
      }

      if (added.length > 0) {
        console.log(chalk.bold(`  New in this audit (${added.length})`));
        for (const change of added.slice(0, 10)) {
          console.log(`    ${statusGlyph(change.to)} ${chalk.bold(change.ruleId)} ${chalk.dim(pageCount(change))}`);
        }
        if (added.length > 10) {
          console.log(chalk.dim(`    …and ${added.length - 10} more`));
        }
        console.log();
      }

      if (removed.length > 0) {
        console.log(`${chalk.bold(`  No longer measured (${removed.length})`)} ${chalk.dim('neither fixed nor worse')}`);
        for (const change of removed.slice(0, 10)) {
          console.log(`    ${chalk.dim('·')} ${chalk.bold(change.ruleId)} ${chalk.dim(`was ${change.from}. ${(change.whyNotMeasured ?? '').slice(0, 100)}`)}`);
        }
        if (removed.length > 10) {
          console.log(chalk.dim(`    …and ${removed.length - 10} more`));
        }
        console.log();
      }

      if (regressed.length === 0 && improved.length === 0 && added.length === 0 && removed.length === 0) {
        console.log(chalk.dim('  No rules changed status.'));
        console.log();
      }

      printSiteFindings(changes);
      printIssues(changes);
      printSite(changes);
      printPages(changes, listed, filters, byRule);
    }

    // A run measured differently is not a regression. Failing CI because the
    // baseline came from a surface with different defaults is the bug this
    // check exists to avoid, not a signal worth acting on.
    const notComparable = !comparison.comparable;
    // With --json, stdout is the JSON document alone: a note goes to stderr for whoever reads the log
    const gated = options.failOnRegression || options.failOnNewIssues;
    const onPages = (rules: ReadonlyArray<{ ruleId: string; pages: number }>) => rules.map(({ ruleId, pages }) => `${ruleId} on ${counted(pages, 'page')}`).join(', ');
    const note = (text: string) => (options.json ? console.error : console.log)(chalk.yellow(`  ${text}`));
    // Against a crawl that read far less, every other page looks new and the score is another site's
    const shared = gated && !named && !notComparable ? sharedPagesOf(db, current, previous) : null;
    if (shared?.pages === 0) {
      note(`No verdict: the earlier crawl read far less of the site and no address is in both. Name another: seomator compare --from <auditId> --to ${current.auditId}`);
      process.exitCode = 2;
      return;
    }
    if (shared) {
      const worse = [...new Set([...(options.failOnRegression ? shared.regressed : []), ...(options.failOnNewIssues ? shared.appeared : [])])];
      note(`The earlier crawl read far less of the site, so the gate reads only the ${counted(shared.pages, 'page')} in both, without the score and the checks that judge a page by the rest of the crawl: ${worse.length > 0 ? `worse in ${worse.join(', ')}` : shared.notCheckedBefore.length + shared.notCheckedNow.length + shared.unknown.length > 0 ? 'nothing is known to be worse' : 'nothing is worse'}.`);
      const more = (text: string) => (options.json ? console.error : console.log)(`    ${text}`);
      if (shared.notCheckedBefore.length > 0) more(`Not checked before, so not known to be new: ${onPages(shared.notCheckedBefore)}`);
      if (shared.notCheckedNow.length > 0) more(`Not all checked this time, so a new fault may not show: ${onPages(shared.notCheckedNow)}`);
      for (const { ruleId, pages, why } of shared.unknown) more(`Whether an address is newly broken cannot be told: ${ruleId} on ${counted(pages, 'page')}, ${why}`);
      if (shared.leftOut.length > 0) more(`Worse on these pages, and left out since more of the site was read: ${shared.leftOut.join(', ')}`);
      more(`Checks left out: ${[...COVERAGE_RULES].sort().map((ruleId) => (FOLLOWED_LINKS.has(ruleId) ? `${ruleId} (on pages with over ${FOLLOWED_LINKS.get(ruleId)} internal links, or whose links are not stored)` : ruleId)).join(', ')}`);
      process.exitCode = worse.length > 0 ? 1 : 0;
      return;
    }
    const regressionFound = !notComparable && ((scoreDelta ?? 0) < 0 || regressed.length > 0);
    // Pages a check had no answer on count as measured now, not as appeared: a new broken address there is still new
    const broken = options.failOnNewIssues && !notComparable ? newlyBrokenOf(db, current, previous) : [];
    if (broken.length > 0) note(`Newly broken addresses on pages the earlier audit could not check in full: ${onPages(broken)}`);
    const newIssues = broken.length > 0 || (!notComparable && changes.issues.some((rule) => !rule.advisory && rule.appeared + rule.onNewPages + rule.onBrokenPages + (rule.addresses?.pagesWithAdded ?? 0) > 0));
    if (gated && notComparable) {
      note(
          notices.some(({ code }) => code === 'different-pages')
            ? 'Not failing on regression: the two audits are of different pages, so a difference is no change of either.'
            : 'Not failing on regression: the two audits were measured differently, so any difference is not attributable to the site.'
      );
    }
    const undecided = changes.issues.filter((rule) => !rule.advisory && (rule.addresses?.pagesUnknown ?? 0) > 0);
    if (options.failOnNewIssues && !newIssues && !notComparable && undecided.length > 0) {
      // A gate that passes must say what it could not look at
      (options.json ? console.error : console.log)(chalk.yellow('  No new issue is known. On some pages that had an issue before, whether an address is newly broken cannot be told:'));
      for (const { ruleId, addresses } of undecided) (options.json ? console.error : console.log)(`    ${ruleId}: ${counted(addresses!.pagesUnknown, 'page')}, ${addresses!.whyUnknown}`);
    }
    process.exitCode = (options.failOnRegression && regressionFound) || (options.failOnNewIssues && newIssues) ? 1 : 0;
  } finally {
    closeAuditsDatabase();
  }
}
