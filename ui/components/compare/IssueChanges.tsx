/**
 * Every rule whose issue came, went or changed, counted page by page. Only
 * "Resolved" is green: a page that is gone, was not crawled or was not measured
 * has fixed nothing.
 */

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { issueCarried, issueMoved } from '../../../src/storage/audits-db/crawl-diff-model.js';
import type { CrawlChanges } from '../../../electron/shared/ipc-types.js';
import { Figure } from './ChangedPages.js';
import { Section, count } from './words.js';

const FIRST = 12;

export function IssueChanges({ changes }: { changes: CrawlChanges }) {
  const [all, setAll] = useState(false);
  const [carriedToo, setCarriedToo] = useState(false);
  const carried = changes.issues.filter(issueCarried);
  const moved = changes.issues.filter((rule) => issueMoved(rule) || (carriedToo && issueCarried(rule)));
  const rows = all ? moved : moved.slice(0, FIRST);

  return (
    <Section
      title="Issues, page by page"
      note="Pages each check warns or fails on. Resolved means the page was crawled again and now passes. A page that is gone, was not crawled or was not measured this time counts as neither better nor worse."
    >
      {rows.length === 0 ? (
        <p className="text-[13px] text-[var(--color-text-muted)]">No issue came or went on a page of both audits.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="tbl text-[13px] min-w-[860px]">
            <thead>
              <tr>
                <th scope="col">Issue</th>
                <th scope="col" className="num">Pages</th>
                <th scope="col" className="num" title="On a page of both audits, only now">Appeared</th>
                <th scope="col" className="num" title="On a URL the earlier audit did not have, or a page that now answers with an error or redirects">On new or broken</th>
                <th scope="col" className="num" title="A page of both audits that had it and now passes">Resolved</th>
                <th scope="col" className="num" title="Had it, and is no longer a page or was not crawled this time">Gone or not crawled</th>
                <th scope="col" className="num" title="The check took no reading in one of the audits">Not measured</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((rule) => (
                <tr key={rule.ruleId} className="row-link hover:bg-[var(--color-bg-hover)]">
                  <td>
                    <Link to={{ search: `?rule=${encodeURIComponent(rule.ruleId)}&all=1` }} preventScrollReset className="row-link-target underline-offset-[3px] hover:underline" title="Show the pages">
                      {rule.ruleName}
                    </Link>
                    <span className="block font-mono text-xs text-[var(--color-text-muted)]">
                      {rule.ruleId}
                      {rule.advisory && ' · advisory'}
                      {rule.worse > 0 && ` · now fails on ${count(rule.worse)}`}
                      {rule.lighter > 0 && ` · now only warns on ${count(rule.lighter)}`}
                    </span>
                    {rule.whyNotMeasured && (
                      <span className="block text-xs text-[var(--color-text-muted)]">Not measured this time: {rule.whyNotMeasured}</span>
                    )}
                  </td>
                  <td className="num figure">
                    {count(rule.before)} → {count(rule.after)}
                  </td>
                  <Figure value={rule.appeared} color="var(--color-fail)" />
                  <Figure value={rule.onNewPages + rule.onBrokenPages} color="var(--color-fail)" />
                  <Figure value={rule.resolved} color="var(--color-pass)" />
                  <Figure value={rule.onGonePages + rule.onUnseenPages} />
                  <Figure value={rule.notMeasuredNow + rule.newlyMeasured} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap gap-2 mt-3">
        {moved.length > FIRST && (
          <button type="button" className="btn" onClick={() => setAll(!all)}>
            {all ? 'Show fewer' : `Show ${count(moved.length - FIRST)} more`}
          </button>
        )}
        {carried.length > 0 && (
          <button type="button" className="btn btn-ghost h-auto! min-h-8 whitespace-normal! text-left leading-4!" onClick={() => setCarriedToo(!carriedToo)} aria-pressed={carriedToo}>
            {carriedToo ? 'Hide' : 'Show'} {count(carried.length)} that moved only with new, gone or not crawled pages
          </button>
        )}
      </div>
    </Section>
  );
}
