/**
 * What keeps the site from being crawled or indexed, over the fix queue: such a
 * check can be worth little, and then stands far down a list ordered by points.
 * The same list and words as in the reports. Nothing when there is none.
 */

import { Link } from 'react-router-dom';
import { BLOCKERS_NOTE, crawlBlockers } from '../../src/reporters/crawl-blockers.js';
import type { AuditResult } from '../../src/types.js';
import { issueHref } from '../lib/site-view-links.js';
import { StatusShape } from './Status.js';

export function CrawlBlockers({ result, auditId }: { result: AuditResult; auditId: string }) {
  const blockers = crawlBlockers(result);
  if (blockers.length === 0) return null;
  // A cap can name a check that this audit did not list, and then there is no issue to open
  const listed = new Set(result.categoryResults.flatMap(({ results }) => results.map(({ ruleId }) => ruleId)));
  return (
    <section id="crawl-blockers" aria-labelledby="crawl-blockers-title" className="pt-7">
      <h2 id="crawl-blockers-title" className="text-xl leading-7 font-semibold tracking-[-0.01em]">Crawling and indexing blockers</h2>
      <p className="text-sm text-[var(--color-text-secondary)]">{BLOCKERS_NOTE}</p>
      <ul className="mt-3 border-t border-[var(--color-border)]">
        {blockers.map(({ id, ruleId, message, effect, fix }) => (
          <li key={id} className="flex gap-x-3 py-2.5 border-b border-[var(--color-border)] text-[13px] leading-5">
            <span className="queue-shape"><StatusShape status="fail" /></span>
            <div className="min-w-0 max-w-[90ch] [overflow-wrap:anywhere]">
              <p className="text-sm font-medium">{message}</p>
              <p className="text-[var(--color-text-secondary)]">{effect}. {fix}.</p>
              {listed.has(ruleId) && (
                <Link to={issueHref(auditId, ruleId)} className="report-hit report-link">
                  Open the issue
                </Link>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
