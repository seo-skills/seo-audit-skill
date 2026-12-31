/** The history by site: the last score of each, how it got there, and the way to its audits */

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { DomainSummary, ScoreTrendPointDto } from '../../electron/shared/ipc-types.js';
import { getReads } from '../lib/api-client.js';
import { formatDate, getScoreColor } from '../lib/format.js';
import { modelRuns, trendLow } from '../lib/score-change.js';
import { OnePage, ScoreMoved, Unknown } from './AuditList.js';
import { nothingAudited } from './NothingAudited.js';
import { Spark } from './charts/index.js';

/** The scores of a site's last audits of one kind as a small line */
export function SiteTrend({ domain, points, low, width, height }: { domain: string; points: readonly ScoreTrendPointDto[]; low: number; width: number; height: number }) {
  const scores = points.map(({ score }) => score);
  if (scores.length === 0) return <Unknown words="no score yet" />;
  return <Spark label={`Scores of ${domain}, oldest first: ${scores.join(', ')}`} values={scores} lines={modelRuns(points)} low={low} width={width} height={height} />;
}

/**
 * How many audits each site opens. The summary counts the completed ones, and
 * the list of a site has the stopped and the running ones too.
 */
function useAuditCounts(sites: readonly DomainSummary[]): Map<string, number> {
  const [counts, setCounts] = useState<Map<string, number>>(() => new Map());
  useEffect(() => {
    let gone = false;
    Promise.all(sites.map(async ({ domain }) => [domain, await getReads().countAudits(domain)] as const))
      .then((all) => !gone && setCounts(new Map(all)))
      // The rows stand without it
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [sites]);
  return counts;
}

export function SiteList({ sites }: { sites: readonly DomainSummary[] }) {
  const counts = useAuditCounts(sites);
  const low = trendLow(sites.map(({ trend }) => trend));
  return (
    <>
      <div className="table-sticky">
        <table className="tbl tbl-history tbl-sites text-sm [&_td]:align-middle">
          <thead>
            <tr>
              <th>Site</th>
              <th>Score, audit by audit</th>
              <th className="num">Score</th>
              <th className="num">Change</th>
              <th className="num">Pages</th>
              <th>Last audit</th>
              <th className="num">Audits</th>
            </tr>
          </thead>
          <tbody>
            {sites.map((site) => {
              const { domain, latest } = site;
              const score = nothingAudited(latest) ? null : latest.overallScore;
              const audits = counts.get(domain);
              return (
                <tr key={domain} className="row-link cursor-pointer hover:bg-[var(--color-bg-hover)] transition-colors">
                  <td data-cell="site" className="max-w-md">
                    <span className="flex items-center gap-3 min-w-0">
                      <Link to={`/?domain=${encodeURIComponent(domain)}`} className="row-link-target truncate font-medium">{domain}</Link>
                      {!latest.crawl && <OnePage />}
                    </span>
                  </td>
                  <td data-cell="trend"><SiteTrend domain={domain} points={site.trend} low={low} width={150} height={28} /></td>
                  <td data-cell="score" className="num figure font-medium" style={{ color: getScoreColor(score) }}>
                    {score === null ? <Unknown words="no score" /> : Math.round(score)}
                  </td>
                  <td data-cell="change" className="num figure"><ScoreMoved change={site.scoreDelta} modelChanged={site.scoringModelChanged} /></td>
                  <td data-cell="pages" data-unit={latest.pagesAudited === 1 ? 'page' : 'pages'} className="num figure">{latest.pagesAudited.toLocaleString('en-US')}</td>
                  <td data-cell="when" className="figure text-[13px] text-[var(--color-text-muted)] whitespace-nowrap">{formatDate(latest.startedAt)}</td>
                  <td data-cell="audits" data-unit={audits === 1 ? 'audit' : 'audits'} className="num figure">
                    {audits === undefined ? <Unknown words="not counted yet" /> : audits.toLocaleString('en-US')}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[13px] text-[var(--color-text-secondary)]">
        The lines start at {low}, and join audits of one kind and one scoring model. A site opens its own trend and its audits.
      </p>
    </>
  );
}
