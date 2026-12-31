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

/** The part after "Interrupted after 93 pages: " */
export function checksNotRun({ rulesAsked, skippedRules }: InterruptedCrawl): string {
  if (skippedRules.length === 0) return 'the score covers those pages, not the whole site';
  const subjects = SUBJECTS.filter(([, rules]) => skippedRules.some((id) => rules.test(id))).map(([name]) => name);
  const named = subjects.slice(0, NAMED_SUBJECTS).join(', ');
  const covered = skippedRules.every((id) => SUBJECTS.slice(0, NAMED_SUBJECTS).some(([, rules]) => rules.test(id)));
  // How many there were then is not known, and today's number is another version's
  if (rulesAsked === null) return `the checks that need the whole site did not run${named ? ` (${named}${covered ? '' : ' and others'})` : ''}; how many is not recorded`;
  return `${count(skippedRules.length)} of ${count(rulesAsked)} checks did not run${named ? ` (${named}${covered ? '' : ' and others'})` : ''}`;
}

/** What the score of such a crawl is worth, in the words every report uses */
export const PARTIAL_SCORE = 'The score covers the pages and checks that were done, not the whole site.';

function count(n: number): string {
  return n.toLocaleString('en-US');
}
