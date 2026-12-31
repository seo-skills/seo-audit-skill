/**
 * Every rule whose issue came, went or changed, counted page by page; one leads to its pages in the
 * list below. Only
 * "Resolved" is green: a page that is gone, was not crawled or was not measured
 * has fixed nothing.
 */

import { Link, useSearchParams } from 'react-router-dom';
import { STAY, jumpTo } from '../../lib/navigation.js';
import { useEntryState } from '../../lib/useEntryState.js';
import { issueCarried, issueMoved, ownIssues } from '../../../src/storage/audits-db/crawl-diff-model.js';
import type { CrawlChanges } from '../../../electron/shared/ipc-types.js';
import { CHANGED_PAGES, Figure } from './ChangedPages.js';
import { ExportRows } from './ExportRows.js';
import { Section, count } from './words.js';

const FIRST = 12;

export function IssueChanges({ changes }: { changes: CrawlChanges }) {
  const [all, setAll] = useEntryState('issues-all', false);
  const [carriedToo, setCarriedToo] = useEntryState('issues-carried', false);
  const picked = useSearchParams()[0].get('rule');
  // What is about the site stands above, once; the export has it here too
  const issues = ownIssues(changes.issues);
  const carried = issues.filter(issueCarried);
  const moved = issues.filter((rule) => issueMoved(rule) || (carriedToo && issueCarried(rule)));
  const rows = all ? moved : moved.slice(0, FIRST);

  return (
    <Section
      id="issue-changes"
      title="Issues, page by page"
      note="Pages each check warns or fails on. Resolved means the page was crawled again and now passes. A page that is gone, was not crawled or was not measured this time counts as neither better nor worse."
    >
      {rows.length === 0 ? (
        <p className="text-[13px] text-[var(--color-text-muted)]">No issue came or went on a page of both audits.</p>
      ) : (
        <div className="table-sticky">
          <table className="tbl text-[13px] min-w-[860px]">
            <thead>
              <tr>
                <th scope="col">Issue</th>
                <th scope="col" className="num">Pages</th>
                <th scope="col" className="num" title="On a page of both audits, only now">Appeared</th>
                <th scope="col" className="num" title="On a URL the earlier audit did not have, or a page whose address now redirects or answers an error">New, redirects or errors</th>
                <th scope="col" className="num" title="A page of both audits that had it and now passes">Resolved</th>
                <th scope="col" className="num" title="Had it, and is no longer a page or was not crawled this time; or had it only as an error page or redirect, and is a page now. None of these is a fix">Gone or not crawled</th>
                <th scope="col" className="num" title="The check took no reading in one of the audits">Not measured</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((rule) => (
                <tr key={rule.ruleId} className={`row-link hover:bg-[var(--color-bg-hover)] ${rule.ruleId === picked ? 'bg-[var(--color-bg-hover)]' : ''}`}>
                  <td>
                    <Link
                      to={{ search: `?rule=${encodeURIComponent(rule.ruleId)}&all=1` }}
                      state={STAY}
                      onClick={(event) => {
                        // The pages are in the list below: go to it, or a click here looks like nothing happened
                        if (!event.metaKey && !event.ctrlKey && !event.shiftKey) jumpTo(CHANGED_PAGES);
                      }}
                      aria-current={rule.ruleId === picked || undefined}
                      className={`row-link-target underline-offset-[3px] hover:underline ${rule.ruleId === picked ? 'font-semibold' : ''}`}
                      title="Show these pages in the list below"
                    >
                      {rule.ruleName}
                    </Link>
                    <span className="block font-mono text-xs text-[var(--color-text-muted)]">
                      {rule.ruleId}
                      {rule.advisory && ' · advisory'}
                      {rule.worse > 0 && ` · now fails on ${count(rule.worse)}`}
                      {rule.lighter > 0 && ` · now only warns on ${count(rule.lighter)}`}
                    </span>
                    {rule.addresses && rule.addresses.pages > 0 && (
                      <span className="block text-xs text-[var(--color-text-secondary)]">
                        Not the same addresses on {count(rule.addresses.pages)} {rule.addresses.pages === 1 ? 'page' : 'pages'} that had it before too: {count(rule.addresses.added)} broken now, {count(rule.addresses.gone)} no longer
                        {(rule.addresses.addedUnnamed ?? 0) > 0 && `, and at least ${count(rule.addresses.addedUnnamed!)} more broken now, not stored which`}
                        {(rule.addresses.goneUnnamed ?? 0) > 0 && `, and at least ${count(rule.addresses.goneUnnamed!)} more no longer, not stored which`}
                      </span>
                    )}
                    {rule.addresses?.whyUnknown && (
                      <span className="block text-xs text-[var(--color-text-muted)]">
                        Addresses not known to be the same on {count(rule.addresses.pagesUnknown)} {rule.addresses.pagesUnknown === 1 ? 'page' : 'pages'}: {rule.addresses.whyUnknown}
                      </span>
                    )}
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
                  <Figure value={rule.onGonePages + rule.onErrorPages + rule.onUnseenPages} />
                  <Figure value={rule.notMeasuredNow + rule.newlyMeasured} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap gap-2 mt-3">
        {changes.issues.some((rule) => issueMoved(rule) || issueCarried(rule)) && <ExportRows changes={changes} rows="issues" label="Export every issue that changed" />}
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
