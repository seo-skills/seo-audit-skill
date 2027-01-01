/**
 * What differs between two audits though the HTML of the page does not: the
 * page did not change, the measurement did. Such a difference is no fix and
 * nothing new, so it has no colour. Pages where it is not known are counted
 * apart, and never as the same.
 */

import { RENDERED_HTML_RULES, SERVED_HTML_RULES } from '../../../src/audit/html-rules.js';
import { MEASUREMENT_CHANGED, addressesDiffer, issueCarried, issueMoved, ownIssues, sameHtmlWords, type IssueChange, type PageComparison, type RuleIssueChange } from '../../../src/storage/audits-db/crawl-diff-model.js';
import type { CrawlChanges } from '../../../electron/shared/ipc-types.js';
import { issueNameOf } from '../../lib/fixes.js';
import { ToPages } from './ToPages.js';
import { count } from './words.js';
import './compare.css';

export const MEASURED = 'measured-differently';

export const pagesOf = (n: number) => `${count(n)} ${n === 1 ? 'page' : 'pages'}`;

/** How many times an issue went this way on these rules, and how many of them the measurement did */
export function measuredOf(rules: readonly RuleIssueChange[], of: 'resolved' | 'appeared'): { all: number; measured: number } {
  return rules.reduce((sum, rule) => ({ all: sum.all + rule[of], measured: sum.measured + (rule.sameHtml?.[of] ?? 0) }), { all: 0, measured: 0 });
}

/** How much of it the measurement did, after the number of all of it; nothing where it did none */
export function measuredPart(by: { all: number; measured: number }): string | null {
  if (by.measured === 0) return null;
  return `${onlyMeasured(by) ? (by.all === 1 ? 'only' : 'all only') : `${count(by.measured)} of them only`} measured differently`;
}

/** Whether nothing of it is the site's doing, so that it is neither a fix nor worse */
export const onlyMeasured = ({ all, measured }: { all: number; measured: number }): boolean => all > 0 && measured === all;

/** Rules whose every move, on whatever page, was the measurement's */
export function measuredRules(issues: readonly RuleIssueChange[]): Set<string> {
  return new Set(
    issues
      .filter(({ sameHtml, resolved, appeared, worse, lighter, onNewPages, onBrokenPages, onGonePages, onErrorPages, onUnseenPages, notMeasuredNow, newlyMeasured }) => {
        if (!sameHtml || onNewPages + onBrokenPages + onGonePages + onErrorPages + onUnseenPages + notMeasuredNow + newlyMeasured > 0) return false;
        const moved = resolved + appeared + worse + lighter;
        return moved > 0 && moved === sameHtml.resolved + sameHtml.appeared + sameHtml.severity;
      })
      .map(({ ruleId }) => ruleId)
  );
}

/**
 * Whether every issue that moved, on Compare or behind a score, was only
 * measured differently, with no page or site finding that came, went or
 * changed: then no better or worse score is the site's doing.
 */
export function onlyMeasurementMoved({ issues, pages: { kinds }, siteFindings }: CrawlChanges): boolean {
  if (kinds.new + kinds.gone + kinds['not-seen'] > 0 || siteFindings.some(({ change }) => change !== 'stayed')) return false;
  const measured = measuredRules(issues);
  const moved = ownIssues(issues).filter((rule) => !rule.advisory && (issueMoved(rule) || issueCarried(rule)));
  return moved.length > 0 && moved.every(({ ruleId }) => measured.has(ruleId));
}

/** Why such a score change has no colour */
export const ONLY_MEASURED = 'every issue that moved was only measured differently';

/** Beside a value or an issue that differs though the HTML does not */
export const MEASURED_MARK = <span className="text-[var(--color-text-muted)]"> (HTML the same)</span>;

/** Of a page's facts: what is read from its HTML alone */
const FROM_HTML: ReadonlySet<string> = new Set(['title', 'description', 'h1', 'words']);

/**
 * What the two audits' HTML says of the changes of one page: `all` of them are
 * the measurement's, or `some`; `unknown` where the HTML of both was not
 * compared and something read from it differs; null when the page did change,
 * or nothing on it did.
 */
export function measuredOnPage(page: PageComparison): 'all' | 'some' | 'unknown' | null {
  const facts = page.facts.filter(({ state }) => state === 'changed');
  const issues = ownIssues(page.issues).filter((issue) => !UNMEASURED.has(issue.change) && (issue.change !== 'stayed' || addressesDiffer(issue)));
  const metrics = page.metrics.filter(({ state }) => state === 'changed');
  const moved = [...facts, ...issues, ...metrics];
  if (page.html === 'same') {
    const measured = moved.filter(({ sameHtml }) => sameHtml).length;
    if (measured === 0 && !page.contentEdited) return null;
    return measured === moved.length ? 'all' : 'some';
  }
  // One that answers differently did change, whatever became of its HTML
  if (page.html === 'changed' || page.presence !== 'both' || page.kinds.some((kind) => ['gone', 'not-seen', 'status', 'redirect', 'indexability'].includes(kind))) return null;
  const read = page.contentEdited || facts.some(({ fact }) => FROM_HTML.has(fact)) || issues.some(({ ruleId, change }) => MOVED.has(change) && (SERVED_HTML_RULES.has(ruleId) || RENDERED_HTML_RULES.has(ruleId)));
  return read ? 'unknown' : null;
}

/** Nothing of the page moved where a check gave no answer in one of the two */
const UNMEASURED: ReadonlySet<IssueChange> = new Set(['not-measured-now', 'measured-now']);

const MOVED: ReadonlySet<IssueChange> = new Set(['appeared', 'resolved', 'worse', 'lighter']);

/** That, in a sentence for the view of one page; null when there is nothing to say */
export function measuredSentence(page: PageComparison): string | null {
  const measured = measuredOnPage(page);
  if (measured === null) return null;
  if (measured === 'unknown') return 'It is not known whether the page changed or the measurement: the HTML of the two audits was not compared.';
  const said = `${MEASUREMENT_CHANGED.charAt(0).toUpperCase()}${MEASUREMENT_CHANGED.slice(1)}`;
  return measured === 'all' ? `${said}.` : `The HTML is the same in both audits. For what is read from it alone, ${MEASUREMENT_CHANGED}.`;
}

/** The one sentence at the top; its number is the length of the list it opens */
export function MeasuredNote({ changes: { sameHtml } }: { changes: CrawlChanges }) {
  if (sameHtml.pages === 0) return null;
  return (
    <p role="note" className="mt-4 text-[13px] text-[var(--color-text-secondary)] max-w-[80ch]">
      On <ToPages search="?html=same">{pagesOf(sameHtml.pages)}</ToPages> {MEASUREMENT_CHANGED}.
    </p>
  );
}

/** For its closed row: "62 pages; not known on 4 pages" */
export function measuredAnswer({ sameHtml: { pages, unknown } }: CrawlChanges): string {
  return [pages > 0 && pagesOf(pages), unknown > 0 && `${pages > 0 ? 'not' : 'Not'} known on ${pagesOf(unknown)}`].filter(Boolean).join('; ');
}

export function Measured({ changes: { sameHtml, issues } }: { changes: CrawlChanges }) {
  const rules = ownIssues(issues)
    .flatMap((rule) => {
      const words = sameHtmlWords(rule);
      return words && rule.sameHtml ? [{ id: rule.ruleId, name: issueNameOf(rule), words, pages: rule.sameHtml.resolved + rule.sameHtml.appeared + rule.sameHtml.severity }] : [];
    })
    .sort((a, b) => b.pages - a.pages);
  return (
    <div className="space-y-3 text-[13px]">
      {sameHtml.pages > 0 && (
        <>
          <p className="text-[var(--color-text-secondary)] max-w-[80ch]">
            The HTML is the same in both audits and what was read from it is not. That comes from SEOmator’s version or its settings: it is no fix, and an issue that appeared this way was there before.
          </p>
          <ul className="measured">
            {sameHtml.values.map(({ name, label, pages }) => (
              <li key={`value ${name}`}>
                <span className="font-medium">{label}</span> <span className="text-[var(--color-text-secondary)]">differs on {pagesOf(pages)}</span>
              </li>
            ))}
            {rules.map(({ id, name, words }) => (
              <li key={id} title={id}>
                <span className="font-medium">{name}</span> <span className="text-[var(--color-text-secondary)]">{words}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {sameHtml.unknown > 0 && (
        <p className="text-[var(--color-text-secondary)] max-w-[80ch]">
          On {pagesOf(sameHtml.unknown)} it is not known whether the page changed or the measurement: the HTML of both audits is not stored, or was not compared.
        </p>
      )}
    </div>
  );
}
