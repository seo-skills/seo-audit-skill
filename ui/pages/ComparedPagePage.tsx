/** Everything that changed on one page between two audits. */

import type { ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { getReads } from '../lib/api-client.js';
import { useAsync } from '../lib/hooks.js';
import { safeHref } from '../lib/format.js';
import { pageHref } from '../lib/page-links.js';
import { PageError, readFailure } from '../components/PageError.js';
import { Status, type StatusKind } from '../components/Status.js';
import { BackLink } from '../components/BackLink.js';
import { PageDiffView } from '../components/page/PageDiffView.js';
import { FactValue, Section, count, metricValue, pagePlace, pageViewHref } from '../components/compare/words.js';
import { ISSUE_CHANGES, type IssueChange, type PageComparison, type PageIssueRow } from '../../src/storage/audits-db/crawl-diff-model.js';

export function ComparedPagePage() {
  const { id = '', against = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const url = params.get('url') ?? '';
  const page = useAsync(() => getReads().comparePage(id, against, url), [id, against, url]);

  const failure = readFailure(page);
  if (failure) {
    return (
      <PageError
        kind={failure}
        {...(failure === 'read-failed' && { title: 'Could not compare this page' })}
        {...((failure === 'read-failed' || failure === 'not-found') && { message: page.error ?? undefined })}
        onRetry={page.reload}
        links={[{ to: `/compare/${id}/${against}`, label: 'All changes' }]}
      />
    );
  }
  if (page.loading && !page.data) return <p className="max-w-[var(--content-max-width)] mx-auto p-6 text-sm text-[var(--color-text-muted)]">Comparing…</p>;
  if (!page.data) return <PageError kind="not-found" message={`Neither audit has the page ${url}.`} />;

  return (
    <div className="max-w-[var(--content-max-width)] mx-auto px-4 md:px-6 py-4">
      <nav className="text-[13px] text-[var(--color-text-muted)]">
        <BackLink to={`/compare/${id}/${against}`}>all changes</BackLink>
      </nav>
      <PageComparisonView
        page={page.data}
        audits={{ before: against, after: id }}
        content={
          <PageDiffView
            url={url}
            auditId={id}
            against={against}
            onAgainst={(version, newer) =>
              navigate(newer ? pageViewHref(version.auditId, id, url) : pageViewHref(id, version.auditId, url), { replace: true })
            }
          />
        }
      />
    </div>
  );
}

export function PageComparisonView({ page, content, audits }: { page: PageComparison; /** Named to link to the page in each of them */ audits?: { before: string; after: string }; /** What changed in the page's text and HTML */ content?: ReactNode }) {
  const place = pagePlace(page);
  const changed = page.facts.filter((fact) => fact.state === 'changed');
  const same = page.facts.filter((fact) => fact.state === 'same');
  const skipped = page.facts.filter((fact) => fact.state === 'not-compared');
  const numbers = page.metrics.filter((metric) => metric.state !== 'same').sort((a, b) => ORDER[a.state] - ORDER[b.state]);
  const sameNumbers = page.metrics.length - numbers.length;

  return (
    <>
      <h1 className="mt-4 text-xl leading-7 font-semibold [overflow-wrap:anywhere]">
        <a href={safeHref(page.url)} target="_blank" rel="noreferrer" className="hover:underline underline-offset-[3px]">
          {page.url}
        </a>
      </h1>
      {place && (
        <p className="mt-1 text-sm" style={{ color: place.broke ? 'var(--color-fail)' : 'var(--color-text-secondary)' }}>
          {place.text}
          {page.presence === 'not-requested' && ', which does not say that it is gone. What it had before is listed below.'}
          {page.after?.error && `: ${page.after.error}`}
        </p>
      )}

      {audits && (page.before || page.after) && (
        <p className="mt-2 flex flex-wrap gap-x-4 text-[13px]">
          {page.after && (
            <Link className="underline underline-offset-[3px]" to={pageHref(audits.after, page.url)}>
              The page in the later audit
            </Link>
          )}
          {page.before && (
            <Link className="underline underline-offset-[3px]" to={pageHref(audits.before, page.url)}>
              The page in the earlier audit
            </Link>
          )}
        </p>
      )}

      <Section title="The page">
        {page.facts.length === 0 ? (
          <p className="text-[13px] text-[var(--color-text-muted)]">
            {page.presence === 'both'
              ? 'One of these audits has no page data stored, so only its issues are compared.'
              : 'Only one of the audits has this page, so there is nothing to set it against.'}
          </p>
        ) : (
          <>
            {changed.length > 0 && (
              <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="What changed on the page">
                <table className="tbl text-[13px] min-w-[640px]">
                  <thead>
                    <tr>
                      <th scope="col" className="w-[18%]">Changed</th>
                      <th scope="col" className="w-[41%]">Before</th>
                      <th scope="col">After</th>
                    </tr>
                  </thead>
                  <tbody>
                    {changed.map((fact) => (
                      <tr key={fact.fact}>
                        <th scope="row" className="normal-case! tracking-normal! font-sans! text-[13px]! text-[var(--color-text)]!">{fact.label}</th>
                        <td className="[overflow-wrap:anywhere]"><FactValue fact={fact} side="before" /></td>
                        <td className="[overflow-wrap:anywhere]"><FactValue fact={fact} side="after" /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {page.contentEdited && <p className="mt-3 text-[13px]">The main content was edited.</p>}
            {changed.length === 0 && !page.contentEdited && page.presence === 'both' && (
              <p className="text-[13px]">Nothing on the page itself changed.</p>
            )}
            <div className="mt-3 space-y-1 text-[13px] text-[var(--color-text-muted)]">
              {same.length > 0 && <p>Same in both: {same.map((fact) => fact.label).join(', ')}</p>}
              {[...new Set(skipped.map((fact) => fact.why))].map((why) => (
                <p key={why}>
                  Not compared: {skipped.filter((fact) => fact.why === why).map((fact) => fact.label).join(', ')} ({why})
                </p>
              ))}
            </div>
          </>
        )}
      </Section>

      {content && <Section title="Text and HTML">{content}</Section>}

      <Section title="Issues on this page">
        {page.issues.length === 0 ? (
          <p className="text-[13px] text-[var(--color-text-muted)]">No issue on this page in either audit.</p>
        ) : (
          <div className="space-y-6">
            {ISSUE_CHANGES.map(({ change, label }) => (
              <IssueGroup key={change} change={change} label={label} issues={page.issues.filter((issue) => issue.change === change)} />
            ))}
          </div>
        )}
      </Section>

      {page.metrics.length > 0 && (
        <Section title="Numbers" note="A number that did not move further than it does by itself between two loads is muted, and does not make the page changed.">
          {numbers.length > 0 && (
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Numbers, before and after">
              <table className="tbl text-[13px] min-w-[640px]">
                <thead>
                  <tr>
                    <th scope="col">Number</th>
                    <th scope="col" className="num">Before</th>
                    <th scope="col" className="num">After</th>
                    <th scope="col">Note</th>
                  </tr>
                </thead>
                <tbody>
                  {numbers.map((metric) => (
                    <tr key={metric.metric} className={metric.state === 'changed' ? undefined : 'text-[var(--color-text-muted)]'}>
                      <td>{metric.label}</td>
                      <td className="num figure">{metricValue(metric.before, metric.unit)}</td>
                      <td className="num figure">{metricValue(metric.after, metric.unit)}</td>
                      <td>{metric.why ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {sameNumbers > 0 && (
            <p className="mt-3 text-[13px] text-[var(--color-text-muted)]">
              {count(sameNumbers)} {numbers.length > 0 ? 'more are' : sameNumbers === 1 ? 'number is' : 'numbers are'} the same in both.
            </p>
          )}
        </Section>
      )}
    </>
  );
}

const ORDER = { changed: 0, moved: 1, 'not-measured': 2, same: 3 } as const;

/** Only these read as worse; green is for `resolved` alone */
const WORSE: readonly IssueChange[] = ['appeared', 'new-page', 'broken-page', 'worse'];

function IssueGroup({ change, label, issues }: { change: IssueChange; label: string; issues: PageIssueRow[] }) {
  if (issues.length === 0) return null;
  const color = change === 'resolved' ? 'var(--color-pass)' : WORSE.includes(change) ? 'var(--color-fail)' : 'var(--color-text)';
  const list = (
    <ul className="tbl mt-2 text-[13px]">
      {issues.map((issue) => (
        <li key={issue.ruleId} className="px-3 py-2 border-b border-[var(--color-border)] last:border-b-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="font-medium">{issue.ruleName}</span>
            <code className="text-xs text-[var(--color-text-muted)]">
              {issue.ruleId}
              {issue.advisory && ' · advisory'}
            </code>
            <span className="ml-auto flex items-center gap-2">
              <Side value={issue.before} change={change} side="before" />
              <span aria-hidden="true">→</span>
              <Side value={issue.after} change={change} side="after" />
            </span>
          </div>
          {(issue.afterMessage ?? issue.beforeMessage) && (
            <p className="mt-0.5 text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">{issue.afterMessage ?? issue.beforeMessage}</p>
          )}
        </li>
      ))}
    </ul>
  );
  if (change === 'stayed') {
    return (
      <details>
        <summary className="cursor-pointer text-sm font-semibold">
          {label} <span className="figure">{issues.length}</span>
        </summary>
        {list}
      </details>
    );
  }
  return (
    <div>
      <h3 className="text-sm font-semibold" style={{ color }}>
        {label} <span className="figure">{issues.length}</span>
      </h3>
      {list}
    </div>
  );
}

/** What the check said in one audit. No result reads as a pass only where the change says that it was one. */
function Side({ value, change, side }: { value: PageIssueRow['before']; change: IssueChange; side: 'before' | 'after' }) {
  const passed = side === 'before' ? change === 'appeared' : change === 'resolved';
  const status: StatusKind | null = value ?? (passed ? 'pass' : null);
  if (status) return <Status status={status} />;
  const words =
    change === 'not-measured-now' || change === 'measured-now' ? 'Not run' : change === 'broken-page' ? 'No issue' : change === 'not-seen' ? 'Not crawled' : 'No page';
  return <span className="text-[var(--color-text-muted)]">{words}</span>;
}
