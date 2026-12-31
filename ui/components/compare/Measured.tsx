/**
 * What differs between two audits though the HTML of the page does not: the
 * page did not change, the measurement did. Such a difference is no fix and
 * nothing new, so it has no colour. Pages where it is not known are counted
 * apart, and never as the same.
 */

import { ownIssues, sameHtmlWords, type RuleIssueChange } from '../../../src/storage/audits-db/crawl-diff-model.js';
import type { CrawlChanges } from '../../../electron/shared/ipc-types.js';
import { ToPages } from './ToPages.js';
import { count } from './words.js';
import './compare.css';

export const MEASURED = 'measured-differently';

const pagesOf = (n: number) => `${count(n)} ${n === 1 ? 'page' : 'pages'}`;

/** How many times an issue went this way on these rules, and how many of them the measurement did */
export function measuredOf(rules: readonly RuleIssueChange[], of: 'resolved' | 'appeared'): { all: number; measured: number } {
  return rules.reduce((sum, rule) => ({ all: sum.all + rule[of], measured: sum.measured + (rule.sameHtml?.[of] ?? 0) }), { all: 0, measured: 0 });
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

/** The one sentence at the top; its number is the length of the list it opens */
export function MeasuredNote({ changes: { sameHtml } }: { changes: CrawlChanges }) {
  if (sameHtml.pages === 0) return null;
  return (
    <p role="note" className="mt-4 text-[13px] text-[var(--color-text-secondary)] max-w-[80ch]">
      On <ToPages search="?html=same">{pagesOf(sameHtml.pages)}</ToPages> the page did not change; the measurement did.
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
      return words && rule.sameHtml ? [{ id: rule.ruleId, name: rule.ruleName, words, pages: rule.sameHtml.resolved + rule.sameHtml.appeared + rule.sameHtml.severity }] : [];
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
