/**
 * The page-level half of `seomator compare` in a terminal: issues counted page
 * by page, robots.txt and sitemaps, the pages that changed, and one page.
 */
import chalk from 'chalk';
import { createTable } from './table.js';
import { CHANGE_KINDS, ISSUE_CHANGES, NO_PAGE_NOW, SITE_FINDING_FATES, OTHER_ADDRESSES, addressesDiffer, answerNow, issueCarried, issueChangeLabel, issueMoved, ownIssues, issueSummary, sameHtmlWords, type AddressChange, type ChangeKind, type FactChange, type PageChange, type PageComparison, type RuleIssueChange, type SiteFindingSide } from '../storage/audits-db/crawl-diff-model.js';
import { sameWords } from '../rules/count.js';
import type { CrawlChanges, StoredComparison } from '../dashboard/contract.js';

const LISTED_ISSUES = 15;

const count = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
const cell = (n: number, paint: (text: string) => string = String) => (n === 0 ? chalk.dim('–') : paint(count(n)));
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** URLs named under a site finding; `--json` has as many as the check kept */
const LISTED_ITEMS = 5;

/** What changed about the site itself, once each and not once per page */
export function printSiteFindings({ siteFindings }: CrawlChanges): void {
  if (siteFindings.length === 0) return;
  const news = siteFindings.filter(({ change, differs }) => change !== 'stayed' || differs);
  const same = siteFindings.filter((finding) => !news.includes(finding));
  const severalHosts = new Set(siteFindings.flatMap(({ hosts }) => hosts)).size > 1;
  console.log(chalk.bold(`  Site findings (${siteFindings.length})`) + chalk.dim(' about the sitemap, robots.txt and the like: listed once, and no page counts as changed for them'));
  for (const { change, label } of SITE_FINDING_FATES) {
    const paint = change === 'appeared' || change === 'worse' ? chalk.red : change === 'resolved' ? chalk.green : (text: string) => text;
    for (const finding of news.filter((entry) => entry.change === change)) {
      const { before, after } = finding;
      const word = change === 'stayed' ? 'Still there, not the same' : label;
      const statuses = `${before?.status ?? '–'} → ${after?.status ?? '–'}`;
      console.log(`    ${paint(word)}: ${chalk.bold(finding.ruleId)}${finding.advisory ? chalk.dim(' (advisory)') : ''} ${chalk.dim(`${statuses}${severalHosts ? `, ${finding.hosts.join(', ')}` : ''}`)}`);
      // What is there now, or for what is gone, what was
      const said = (side: SiteFindingSide | null) => side !== null && (side.status === 'fail' || side.status === 'warn');
      if (change === 'stayed' && !sameWords(before!.message, after!.message)) console.log(chalk.dim(`      before: ${before!.message}`));
      const shown = said(after) ? after! : before!;
      if (shown.message) console.log(`      ${said(after) ? '' : chalk.dim('before: ')}${shown.message}`);
      if (!said(after) && after?.message) console.log(chalk.dim(`      now: ${after.message}`));
      for (const { value, note } of shown.items.slice(0, LISTED_ITEMS)) console.log(`        ${value}${note ? chalk.dim(` ${note}`) : ''}`);
      if (shown.items.length > LISTED_ITEMS) console.log(chalk.dim(`        …and ${shown.items.length - LISTED_ITEMS} more: --json lists them`));
    }
  }
  if (same.length > 0) console.log(chalk.dim(`    Still there: ${same.map(({ ruleId }) => ruleId).join(', ')}`));
  console.log();
}

/** The addresses that came and went, `most` of each, and what cannot be told */
function printAddresses(change: AddressChange, indent: string, most: number): void {
  const { added, gone, addedUnnamed = 0, goneUnnamed = 0, unknown } = change;
  for (const [list, unnamed, word, paint] of [[added, addedUnnamed, 'broken now', chalk.red], [gone, goneUnnamed, 'no longer', chalk.dim]] as const) {
    for (const address of list.slice(0, most)) console.log(`${indent}${paint(word)}: ${address}`);
    if (list.length > most) console.log(chalk.dim(`${indent}  …and ${count(list.length - most)} more ${word}: --json lists them`));
    if (unnamed > 0) console.log(`${indent}${paint(word)}: at least ${count(unnamed)}${list.length > 0 ? ' more' : ''}, which ones is not stored`);
  }
  if (unknown) console.log(chalk.dim(`${indent}Not known of ${addressesDiffer({ addresses: change }) ? 'the others' : 'its addresses'} whether they are the same: ${unknown}`));
}

/** Checks still there on a page for other broken addresses, which the counts of pages do not show */
function printOtherAddresses(changes: CrawlChanges): void {
  const rules = changes.issues.flatMap((rule) => (rule.addresses && rule.addresses.pages + rule.addresses.pagesUnknown > 0 ? [{ ...rule.addresses, ruleId: rule.ruleId }] : []));
  if (rules.length === 0) return;
  console.log(chalk.bold(`  ${rules.some(({ pages }) => pages > 0) ? OTHER_ADDRESSES : 'Still there, addresses not compared'}`) + chalk.dim(' on pages that had the issue before too'));
  for (const { ruleId, pages, added, gone, addedUnnamed = 0, goneUnnamed = 0, pagesUnknown, whyUnknown } of rules) {
    const parts = [
      ...(pages > 0 ? [`${plural(pages, 'page')}: ${[added > 0 && chalk.red(`${plural(added, 'address', 'addresses')} broken now`), addedUnnamed > 0 && chalk.red(`at least ${count(addedUnnamed)}${added > 0 ? ' more' : ''} broken now, not stored which`), gone > 0 && `${count(gone)} no longer`, goneUnnamed > 0 && `at least ${count(goneUnnamed)}${gone > 0 ? ' more' : ''} no longer, not stored which`].filter(Boolean).join(', ')}`] : []),
      ...(pagesUnknown > 0 ? [chalk.dim(`not known on ${plural(pagesUnknown, 'page')} (${whyUnknown})`)] : []),
    ];
    console.log(`    ${chalk.bold(ruleId)} ${parts.join('; ')}`);
  }
  console.log();
}

export function printIssues(changes: CrawlChanges): void {
  printIssueTable(changes);
  printOtherAddresses(changes);
  printSameHtml(changes);
}

/** Said after a value or an issue that differs on a page whose HTML does not */
const SAME_HTML = 'the HTML is the same: the measurement changed';

/** What came from the measurement and not from the pages; the counts above hold it too */
function printSameHtml({ sameHtml, issues }: CrawlChanges): void {
  const rules = issues.filter((rule) => sameHtmlWords(rule) !== null);
  if (sameHtml.pages > 0) {
    console.log(chalk.bold(`  The page did not change, the measurement did (${plural(sameHtml.pages, 'page')})`) + chalk.dim(' counted above too, and neither an edit nor a fix'));
    for (const { label, pages } of sameHtml.values.slice(0, LISTED_ISSUES)) console.log(`    ${chalk.bold(label)} differs on ${plural(pages, 'page')}`);
    for (const rule of rules.slice(0, LISTED_ISSUES)) console.log(`    ${chalk.bold(rule.ruleId)} ${sameHtmlWords(rule)}${measuredOf(rule)}`);
    const more = Math.max(0, sameHtml.values.length - LISTED_ISSUES) + Math.max(0, rules.length - LISTED_ISSUES);
    if (more > 0) console.log(chalk.dim(`    …and ${more} more: --json lists them all`));
  }
  if (sameHtml.unknown > 0) console.log(chalk.dim(`  Not known on ${plural(sameHtml.unknown, 'page')} whether the page changed or the measurement: the HTML of both audits is not stored, or was not compared.`));
  if (sameHtml.pages + sameHtml.unknown > 0) console.log();
}

/** ", of 12 where it did": how much of the rule's own change that is */
function measuredOf(rule: RuleIssueChange): string {
  const all = rule.resolved + rule.appeared + rule.worse + rule.lighter;
  const { resolved, appeared, severity, unknown } = rule.sameHtml!;
  if (resolved + appeared + severity === all) return chalk.dim(', and on no other page');
  return chalk.dim(`, of ${plural(all, 'page')} in all${unknown > 0 ? ` (not known on ${count(unknown)})` : ''}`);
}

/** The parts of a cell that are not 0, each with its name */
function named(...parts: Array<[pages: number | undefined, name: string]>): string {
  const shown = parts.flatMap(([pages, name]) => (pages ? [`${count(pages)} ${name}`] : []));
  return shown.length > 0 ? shown.join('\n') : chalk.dim('–');
}

function printIssueTable(changes: CrawlChanges): void {
  // A single page says all of this in the lists above
  if (changes.pages.before <= 1 && changes.pages.after <= 1) return;
  const issues = ownIssues(changes.issues);
  // One that only names other addresses has nothing in these columns: it is listed under the table
  const moved = issues.filter((rule) => issueMoved({ ...rule, addresses: undefined }));
  const carried = issues.filter(issueCarried).length;
  if (moved.length + carried === 0) return;
  console.log(chalk.bold(`  Issues, page by page (${moved.length})`));
  const table = createTable({
    head: ['Rule', 'Resolved', 'Appeared', 'Same HTML*', 'Unmeasured', 'New/redirects/errors*', 'Gone/not crawled*', 'Before, after*'],
    colAligns: ['left', 'right', 'right', 'right', 'right', 'right', 'right', 'right'],
    style: { head: ['dim'] },
  });
  for (const rule of moved.slice(0, LISTED_ISSUES)) {
    table.push([
      `${rule.ruleId}${rule.advisory ? chalk.dim(' (advisory)') : ''}`,
      // Green is for a fix: not when every page of it has the same HTML
      cell(rule.resolved, rule.resolved > (rule.sameHtml?.resolved ?? 0) ? chalk.green : undefined),
      cell(rule.appeared, chalk.red),
      named([rule.sameHtml?.resolved, 'resolved'], [rule.sameHtml?.appeared, 'appeared'], [rule.sameHtml?.severity, 'severity'], [rule.sameHtml?.unknown, 'not known']),
      named([rule.notMeasuredNow - rule.noPageNow, 'now'], [rule.noPageNow, 'no page now'], [rule.newlyMeasured, 'before']),
      cell(rule.onNewPages + rule.onBrokenPages, chalk.red),
      cell(rule.onGonePages + rule.onErrorPages + rule.onUnseenPages),
      chalk.dim(`${count(rule.before)}, ${count(rule.after)}`),
    ]);
  }
  if (moved.length > 0) console.log(table.toString());
  if (moved.length > LISTED_ISSUES) console.log(chalk.dim(`  …and ${moved.length - LISTED_ISSUES} more: --json lists them all`));
  if (carried > 0) console.log(chalk.dim(`  ${moved.length > 0 ? '…and ' : ''}${plural(carried, 'rule')} moved only because pages with the issue are new, gone, not crawled this time, or were an error or a redirect before`));
  console.log(chalk.dim('  * Same HTML: of the pages resolved and appeared, those whose HTML is the same in both audits. They were measured differently, and neither fixed nor broken. Not known: the HTML is not stored in both, or was not compared.'));
  if (moved.some(({ noPageNow }) => noPageNow > 0)) console.log(chalk.dim(`  Unmeasured, no page now: ${NO_PAGE_NOW}.`));
  console.log(chalk.dim('  * Before, after: all pages with the issue in each audit. The difference is no number of fixes: pages not measured, gone or not crawled are in it.'));
  console.log(chalk.dim('  * New/redirects/errors: a new URL, or a page whose address now redirects or answers an error. Gone/not crawled: not fixes, and neither is an issue read from an error page that works now.'));
  console.log();
}

export function printSite({ site: { robots, sitemap }, pageFacts }: CrawlChanges): void {
  if (!pageFacts) return;
  if (robots.state === 'not-compared') {
    if (sitemap.state === 'not-compared') return;
    console.log(chalk.dim(`  robots.txt not compared: ${robots.why}`));
    console.log();
  } else if (robots.state !== 'same' && robots.state !== 'absent') {
    const what = { changed: 'changed', added: 'added', removed: 'removed' }[robots.state];
    console.log(chalk.bold(`  robots.txt ${what}`) + chalk.dim(` +${robots.linesAdded} −${robots.linesRemoved}${robots.why ? `, ${robots.why}` : ''}`));
    // Added and removed are not good and bad, so neither is green or red
    for (const line of robots.lines.slice(0, 40)) {
      if (line.kind === 'skipped') console.log(chalk.dim(`      … ${plural(Number(line.text), 'unchanged line')}`));
      else if (line.kind === 'same') console.log(chalk.dim(`      ${line.text}`));
      else console.log(`    ${line.kind === 'added' ? '+' : '−'} ${line.text}`);
    }
    if (robots.lines.length > 40) console.log(chalk.dim('      … --json has the rest'));
    console.log();
  }
  const { added, removed } = sitemap;
  if (added.total + removed.total === 0) return;
  console.log(chalk.bold('  Sitemap') + chalk.dim(` ${count(sitemap.before!)} → ${plural(sitemap.after!, 'URL')}`));
  for (const [sign, list, word] of [['+', added, 'added'], ['−', removed, 'removed']] as const) {
    if (list.total === 0) continue;
    for (const url of list.urls.slice(0, 5)) console.log(`    ${sign} ${url}`);
    if (list.total > 5) console.log(chalk.dim(`      …and ${count(list.total - 5)} more ${word}`));
    if (list.uncertain) console.log(chalk.dim(`      ${list.uncertain}`));
  }
  console.log();
}

const show = (value: string | number | null, max = 70): string => (value === null ? 'none' : typeof value === 'number' ? count(value) : `"${clip(value, max)}"`);
/** A value as it is on the page; codes and yes/no are not quoted */
function factValue(change: FactChange, side: 'before' | 'after', max?: number): string {
  const value = change[side];
  const plain = ['status', 'finalStatus', 'answer', 'indexability', 'sitemap'].includes(change.fact);
  const reason = side === 'before' ? change.beforeReason : change.afterReason;
  return `${plain && value !== null ? value : show(value, max)}${reason ? ` (${clip(reason, 90)})` : ''}`;
}

const labelOf = (kind: ChangeKind) => CHANGE_KINDS.find((k) => k.kind === kind)!.label;
const words = (change: string) => (change === 'broken-page' ? 'on what it answers now' : ISSUE_CHANGES.find((c) => c.change === change)!.label.toLowerCase());

/** A redirect is not a failure, so only an error is red */
function gonePlace(page: PageChange | PageComparison): string {
  const now = answerNow(page);
  const text = now ? `now ${now}` : 'no longer a page';
  return now?.startsWith('redirects') ? chalk.yellow(text) : chalk.red(text);
}

function printChangedPage(page: PageChange, asked: readonly string[]): void {
  const place =
    page.presence === 'new'
      ? ` ${chalk.dim(`new URL, ${page.statusAfter ?? 'no answer'}`)}`
      : page.presence === 'not-requested'
        ? ` ${chalk.dim('not crawled this time')}`
        : page.kinds.includes('gone')
          ? ` ${gonePlace(page)}`
          : page.kinds.includes('not-seen')
            ? ` ${chalk.dim('no answer this time')}`
            : '';
  console.log(`    ${chalk.bold(page.url)}${place}`);
  for (const fact of page.facts) {
    console.log(`      ${fact.label}: ${chalk.dim(factValue(fact, 'before'))} → ${factValue(fact, 'after')}${fact.sameHtml ? chalk.dim(` (${SAME_HTML})`) : ''}`);
  }
  if (page.kinds.includes('content') && !page.facts.some((fact) => fact.fact === 'words')) console.log(`      Main content ${page.sameHtml ? 'read differently, not edited' : 'edited'}`);
  if (page.metrics.length > 0) {
    console.log(`      ${page.metrics.slice(0, 6).map((m) => `${m.label}: ${number(m.before)} → ${number(m.after)}${m.sameHtml ? chalk.dim(' (HTML the same)') : ''}`).join('; ')}${page.metrics.length > 6 ? '; …' : ''}`);
  }
  for (const [change, paint] of [['appeared', chalk.red], ['broken-page', (text: string) => text], ['worse', chalk.red], ['resolved', chalk.green]] as const) {
    const rules = page.issues.filter((issue) => issue.change === change && (!issue.site || asked.includes(issue.ruleId))).map((issue) => `${issue.ruleId}${issue.sameHtml ? chalk.dim(' (HTML the same)') : ''}`);
    if (rules.length > 0) console.log(`      ${paint(words(change))}: ${rules.slice(0, 6).join(', ')}${rules.length > 6 ? ` and ${rules.length - 6} more` : ''}`);
  }
  for (const issue of page.issues) {
    if (!addressesDiffer(issue)) continue;
    console.log(`      ${words(issue.change)}, not the same addresses: ${issue.ruleId}`);
    printAddresses(issue.addresses!, '        ', 3);
  }
}

const number = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 3 });

type Listed = { total: number; pages: PageChange[] };

/** One of several rules asked for: its counts, and the pages that have its issue in either audit */
export interface RulePages extends Listed {
  ruleId: string;
  /** null when no page has its issue in either audit */
  issue: RuleIssueChange | null;
}

function ruleLine(issue: RuleIssueChange | null): string {
  return issue ? issueSummary(issue) : 'no page has this issue in either audit';
}

function printListed(listed: Listed, asked: readonly string[]): void {
  for (const page of listed.pages) printChangedPage(page, asked);
  const left = listed.total - listed.pages.length;
  if (left > 0) console.log(chalk.dim(`    …and ${count(left)} more: --limit ${listed.total}, --changed <kind> or --json`));
  if (listed.total === 0) console.log(chalk.dim('    None with this filter.'));
}

/** @param rulePages - With `filters.ruleIds`, one entry for each, listed under its own heading */
export function printPages(changes: CrawlChanges, listed: Listed, filters: { kinds?: ChangeKind[]; ruleId?: string; ruleIds?: string[] }, rulePages: readonly RulePages[] = []): void {
  const { pages } = changes;
  const kinds = CHANGE_KINDS.filter(({ kind }) => pages.kinds[kind] > 0);
  if (kinds.length === 0 && !filters.kinds && !filters.ruleId && !filters.ruleIds) {
    // A single page with nothing to report: "No rules changed status" said it
    if (pages.before <= 1 && pages.after <= 1) return;
    console.log(chalk.dim(changes.pageFacts ? `  No page changed (${plural(pages.both, 'page')} in both audits).` : '  No page gained or lost an issue.'));
    console.log();
    return;
  }
  console.log(chalk.bold(`  Pages that changed (${count(pages.changed)})`) + chalk.dim(` ${count(pages.before)} URLs before, ${count(pages.after)} after, ${count(pages.both)} in both`));
  console.log(chalk.dim(`    ${kinds.map(({ kind }) => `${labelOf(kind)} ${count(pages.kinds[kind])}`).join(' · ')}`));
  console.log();
  if (filters.ruleIds) {
    for (const { ruleId, issue, ...pages } of rulePages) {
      console.log(`  ${chalk.bold(ruleId)} ${chalk.dim(ruleLine(issue))}`);
      printListed(pages, [ruleId]);
      console.log();
    }
  } else printListed(listed, filters.ruleId ? [filters.ruleId] : []);
  if (listed.pages.length > 0) console.log(chalk.dim('\n  One page in full: seomator compare <domain> --page <url>'));
  console.log();
}

/** Every difference on one page, and what stayed the same */
export function printPage(page: PageComparison, comparison: Pick<StoredComparison, 'current' | 'previous'>): void {
  console.log();
  console.log(chalk.bold(page.url));
  console.log(chalk.dim(`  ${comparison.previous.auditId} → ${comparison.current.auditId}`));
  if (page.presence !== 'both') {
    console.log(page.presence === 'new' ? '  New: the earlier audit did not request it' : '  Not crawled this time, which does not say that it is gone');
  } else if (page.kinds.includes('gone')) console.log(`  ${gonePlace(page)}`);
  console.log();

  const changed = page.facts.filter((fact) => fact.state === 'changed');
  const same = page.facts.filter((fact) => fact.state === 'same');
  const skipped = page.facts.filter((fact) => fact.state === 'not-compared');
  for (const fact of changed) {
    console.log(`  ${chalk.bold(fact.label)}`);
    console.log(`    ${chalk.dim('before')}  ${factValue(fact, 'before', 300)}`);
    console.log(`    ${chalk.dim('after')}   ${factValue(fact, 'after', 300)}${fact.sameHtml ? chalk.dim(' (HTML the same)') : ''}`);
  }
  if (page.html === 'same' && [...page.facts, ...page.metrics, ...page.issues].some(({ sameHtml }) => sameHtml)) {
    console.log(`  ${chalk.bold('The HTML is the same in both audits')}: what is marked so below was measured differently, and was not edited`);
  }
  if (page.contentEdited) console.log(`  ${chalk.bold('Main content')} ${page.html === 'same' ? 'read differently, not edited' : 'edited'}`);
  if (same.length > 0) console.log(chalk.dim(`  Same in both: ${same.map((fact) => fact.label).join(', ')}`));
  for (const why of new Set(skipped.map((fact) => fact.why))) {
    console.log(chalk.dim(`  Not compared: ${skipped.filter((fact) => fact.why === why).map((fact) => fact.label).join(', ')} (${why})`));
  }
  if (page.facts.length > 0) console.log();

  const moved = page.metrics.filter((metric) => metric.state === 'changed' || metric.state === 'moved');
  if (moved.length > 0) {
    console.log(chalk.bold('  Numbers'));
    for (const metric of [...moved].sort((a, b) => Number(a.state === 'moved') - Number(b.state === 'moved'))) {
      const line = `    ${metric.label}: ${number(metric.before!)} → ${number(metric.after!)} ${metric.unit === 'count' ? '' : metric.unit}`.trimEnd();
      console.log(metric.state === 'changed' ? `${line}${metric.sameHtml ? chalk.dim(' (HTML the same)') : ''}` : chalk.dim(`${line} (${metric.why})`));
    }
  }
  const unmeasured = page.metrics.filter((metric) => metric.state === 'not-measured');
  for (const why of new Set(unmeasured.map((metric) => metric.why))) {
    console.log(chalk.dim(`    ${why}: ${unmeasured.filter((metric) => metric.why === why).map((metric) => metric.label).join(', ')}`));
  }
  if (moved.length + unmeasured.length > 0) console.log();

  const own = ownIssues(page.issues);
  if (own.length === 0) console.log(chalk.dim('  No issue on this page in either audit.'));
  for (const { change } of ISSUE_CHANGES) {
    const all = own.filter((issue) => issue.change === change);
    const others = change === 'stayed' ? all.filter((issue) => issue.addresses && (addressesDiffer(issue) || issue.addresses.unknown)) : [];
    const issues = all.filter((issue) => !others.includes(issue));
    for (const [title, list] of [[OTHER_ADDRESSES, others.filter(addressesDiffer)], ['Still there, not known whether for the same addresses', others.filter((issue) => !addressesDiffer(issue))]] as const) {
      if (list.length === 0) continue;
      console.log(chalk.bold(`  ${title} (${list.length})`));
      for (const issue of list) {
        console.log(`    ${chalk.bold(issue.ruleId)}`);
        if (issue.beforeMessage !== issue.afterMessage && issue.beforeMessage) console.log(chalk.dim(`      before: ${clip(issue.beforeMessage, 160)}`));
        if (issue.afterMessage) console.log(chalk.dim(`      ${issue.beforeMessage !== issue.afterMessage ? 'now: ' : ''}${clip(issue.afterMessage, 160)}`));
        printAddresses(issue.addresses!, '      ', 50);
      }
    }
    if (issues.length === 0) continue;
    const paint = change === 'resolved' ? chalk.green : ['appeared', 'new-page', 'broken-page', 'worse'].includes(change) ? chalk.red : (text: string) => text;
    console.log(paint(chalk.bold(`  ${issueChangeLabel(change, page)} (${issues.length})`)));
    if (change === 'stayed') {
      console.log(chalk.dim(`    ${issues.map((issue) => issue.ruleId).join(', ')}`));
      continue;
    }
    for (const issue of issues) {
      console.log(`    ${chalk.bold(issue.ruleId)} ${chalk.dim(`${issue.before ?? '–'} → ${issue.after ?? (change === 'resolved' ? 'pass' : '–')}`)}${issue.sameHtml ? chalk.dim(' (HTML the same)') : ''}`);
      const message = issue.afterMessage ?? issue.beforeMessage;
      if (message) console.log(`      ${chalk.dim(clip(message, 160))}`);
      if (issue.addresses) printAddresses(issue.addresses, '      ', 50);
    }
  }
  const site = page.issues.filter((issue) => issue.site);
  if (site.length > 0) {
    // On this page as on every other; what they say is in the comparison of the site
    console.log(chalk.dim(`  About the site, not a change of this page: ${site.map(({ ruleId, change }) => `${ruleId} (${words(change)})`).join(', ')}`));
  }
  console.log();
}
