import type { InterruptedCrawl, StoredAuditResult } from '../types.js';

/** What a reader calls the checks that wait for the whole crawl, most asked about first */
const SUBJECTS: ReadonlyArray<[name: string, rules: RegExp]> = [
  ['broken links', /^links-(?:broken|external-valid)/],
  ['sitemap', /sitemap/],
  ['duplicates', /^content-duplicate|^core-title-unique$/],
  ['orphan pages', /^links-(?:orphan|unreachable)/],
  ['broken images', /^images-broken$/],
  ['redirects', /redirect/],
  ['hreflang', /hreflang/],
];

/** Subjects the line names before it says "and others" */
const NAMED_SUBJECTS = 4;

/**
 * "Interrupted after 93 pages: 83 of 418 checks did not run (broken links,
 * sitemap, duplicates, orphan pages and others)", or null for a run that
 * reached its end. Every report says it beside the score, in these words.
 */
export function interruptedLine(result: Pick<StoredAuditResult, 'interrupted'>): string | null {
  const { interrupted } = result;
  if (!interrupted) return null;
  const { pages } = interrupted;
  return `Interrupted after ${count(pages)} ${pages === 1 ? 'page' : 'pages'}: ${checksNotRun(interrupted)}`;
}

/** Beside a list of skipped checks that the audit did not record */
export const TODAYS_LIST =
  "The audit did not record which checks it was asked for, so how many it skipped is not known. The list is of this version's checks that need the whole site and have no result in the audit: some may not have existed when it ran, so do not count it.";

/** The part after "Interrupted after 93 pages: " */
export function checksNotRun({ rulesAsked, rulesRan, skippedRules }: InterruptedCrawl): string {
  if (skippedRules.length === 0) return 'the score covers those pages, not the whole site';
  const subjects = SUBJECTS.filter(([, rules]) => skippedRules.some((id) => rules.test(id))).map(([name]) => name);
  const named = subjects.slice(0, NAMED_SUBJECTS).join(', ');
  const covered = skippedRules.every((id) => SUBJECTS.slice(0, NAMED_SUBJECTS).some(([, rules]) => rules.test(id)));
  // How many there were then is not known, and today's number is another version's
  if (rulesAsked === null) return `${rulesRan ? `${count(rulesRan)} checks ran, and ` : ''}the checks that need the whole site did not${rulesRan ? '' : ' run'}${named ? ` (${named}${covered ? '' : ' and others'})` : ''}; how many is not recorded`;
  return `${count(skippedRules.length)} of ${count(rulesAsked)} checks did not run${named ? ` (${named}${covered ? '' : ' and others'})` : ''}`;
}

/** Over the checks that answered for a part of the pages */
export const WAITING_TITLE = 'Waited for the end of the crawl';
/** @param finish - How the reader goes on with the crawl: the app has a button for it */
export const waitingNote = (finish: string): string => `On some pages these checks need what the whole crawl knows, and the crawl was interrupted before that. They have no answer for those pages yet; ${finish} to get it.`;
export const WAITING_NOTE = waitingNote('finish the crawl with --resume');

/** "no answer for 20 of 22 pages" for a check that waited, or null */
export function waitingPages({ interrupted }: Pick<StoredAuditResult, 'interrupted'>, ruleId: string): string | null {
  const waiting = interrupted?.waitingRules?.find((rule) => rule.ruleId === ruleId);
  return waiting ? `no answer for ${count(waiting.pages)} of ${count(interrupted!.pages)} ${interrupted!.pages === 1 ? 'page' : 'pages'}` : null;
}

/** What the score of such a crawl is worth, in the words every report uses */
export const PARTIAL_SCORE = 'The score covers the pages and checks that were done, not the whole site.';

function count(n: number): string {
  return n.toLocaleString('en-US');
}
