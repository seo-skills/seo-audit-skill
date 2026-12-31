/** What the overview has besides the engine's charts, each read when it is first shown: broken links by address, the hosts of the crawl, and Link Score */

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { AllLinksDto } from '../../../electron/shared/ipc-types.js';
import { coversSeveralHosts } from '../../../src/pages/page-label.js';
import type { LinkScoreSummary } from '../../../src/types.js';
import { getReads } from '../../lib/api-client.js';
import { useAsync } from '../../lib/hooks.js';
import type { Row } from '../../lib/overview-view.js';
import { pageHref } from '../../lib/page-links.js';
import { UNITS } from '../../lib/site-reports.js';
import { linksHref } from '../../lib/site-view-links.js';
import { Bars, type BarPart } from '../charts/index.js';
import { count } from '../compare/words.js';
import { HostsCovered } from '../HostsCovered.js';
import { UrlList, UrlText } from '../UrlText.js';

const Quiet = ({ children }: { children: ReactNode }) => <p className="late text-[13px] leading-5 text-[var(--color-text-secondary)]">{children}</p>;

/** Addresses shown of a list that opens whole */
const SHOWN = 5;

/** The addresses broken links lead to, those with the most links first */
export function BrokenTargets({ auditId, scope, wide }: { auditId: string; scope: 'internal' | 'external'; wide: boolean }) {
  const read = useAsync(() => getReads().listAllLinks(auditId, { list: 'targets', scope, check: 'broken', limit: SHOWN }), [auditId, scope]);
  if (read.error) return <Quiet>The addresses could not be read: {read.error}</Quiet>;
  if (read.data?.list !== 'targets') return <Quiet>{read.loading ? 'Reading the addresses…' : 'The addresses were not stored.'}</Quiet>;
  return <BrokenRows auditId={auditId} scope={scope} wide={wide} found={read.data} />;
}

export function BrokenRows({ auditId, scope, wide, found }: { auditId: string; scope: 'internal' | 'external'; wide: boolean; found: Extract<AllLinksDto, { list: 'targets' }> }) {
  const urls = found.rows.map(({ target }) => target.url);
  const parts = found.rows.map(({ target, links }): BarPart => ({
    id: target.url,
    label: `${target.url}${target.status === null ? '' : ` (${target.status})`}`,
    name: <UrlText url={target.url} />,
    value: links,
    tone: scope === 'internal' ? 'fail' : 'warn',
    to: linksHref(auditId, { scope, target: target.url }),
  }));
  if (parts.length === 0) return <Quiet>None in this audit.</Quiet>;
  return (
    <>
      <UrlList urls={urls} withHost={scope === 'external'}>
        <Bars label="Addresses the broken links lead to" kind="ranking" unit={UNITS.links} parts={parts} nameWidth={wide ? 440 : 250} />
      </UrlList>
      <p className="mt-2 text-[13px]">
        <Link to={linksHref(auditId, { list: 'targets', scope, check: 'broken' })} className="overview-link">
          {found.total === 1 ? 'The address' : `All ${count(found.total)} addresses`}, and how many pages link to {found.total === 1 ? 'it' : 'them'}
        </Link>
      </p>
    </>
  );
}

/** What stands under the charts of a closed row, which draws it when it is opened */
export function RowExtra({ auditId, extra }: { auditId: string; extra: NonNullable<Row['extra']> }) {
  if (extra === 'broken-external') {
    return (
      <section className="min-w-0 report-wide">
        <h4 className="overview-head text-sm leading-6 font-semibold">Where the broken ones lead</h4>
        <BrokenTargets auditId={auditId} scope="external" wide />
      </section>
    );
  }
  return <FromAudit auditId={auditId} extra={extra} />;
}

function FromAudit({ auditId, extra }: { auditId: string; extra: 'hosts' | 'link-scores' }) {
  const read = useAsync(() => getReads().getAuditDetail(auditId), [auditId]);
  if (read.loading) return <Quiet>Reading…</Quiet>;
  const result = read.data?.result;
  if (!result) return <Quiet>The rest could not be read{read.error ? `: ${read.error}` : '.'}</Quiet>;
  if (extra === 'hosts') {
    const { hosts, outOfScope, outOfScopeHosts } = result.coverage ?? {};
    if (!hosts?.length && !outOfScope?.length) return null;
    return (
      <div className="min-w-0 report-wide overview-hosts">
        <h4 className="text-sm leading-6 font-semibold">Crawled and left out</h4>
        <HostsCovered auditId={auditId} hosts={hosts} outOfScope={outOfScope} outOfScopeHosts={outOfScopeHosts} />
      </div>
    );
  }
  const scores = result.extras?.linkScoreSummary as LinkScoreSummary | undefined;
  // Under five pages there is nothing to rank, as in the report
  if (!scores || scores.pages < 5) return null;
  return <LinkScores auditId={auditId} scores={scores} withHost={coversSeveralHosts(result)} />;
}

function LinkScores({ auditId, scores, withHost }: { auditId: string; scores: LinkScoreSummary; withHost: boolean }) {
  const lists = [
    { title: 'Best linked pages, by Link Score', pages: scores.top },
    { title: 'Link to these pages from stronger ones', pages: scores.lowestIndexable },
  ].filter(({ pages }) => pages.length > 0);
  return (
    <>
      {lists.map(({ title, pages }) => (
        <section key={title} className="min-w-0">
          <div className="overview-head">
            <h4 className="text-sm leading-6 font-semibold">{title}</h4>
          </div>
          <UrlList urls={pages.map(({ url }) => url)} withHost={withHost}>
            <ol className="text-[13px] leading-6">
              {pages.map(({ url, score }) => (
                <li key={url} className="flex gap-3">
                  <span className="figure w-10 flex-none text-right">{score.toFixed(1)}</span>
                  <Link to={pageHref(auditId, url)} className="min-w-0 flex-1 overview-link">
                    <UrlText url={url} />
                  </Link>
                </li>
              ))}
            </ol>
          </UrlList>
        </section>
      ))}
      <p className="report-wide text-[13px] leading-5 text-[var(--color-text-secondary)]">Link Score: 100 is the most strongly linked page of this crawl. It is a measure, and moves no score.</p>
    </>
  );
}
