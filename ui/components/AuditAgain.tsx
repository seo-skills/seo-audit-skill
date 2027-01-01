/**
 * The sites audited last, each to be audited again in one click with the
 * settings of its last run (DESIGN.md, New audit). What a run did not record
 * starts at the form's defaults, and its row says so. Where that run ignored the
 * site's crawl-delay, or used project settings this one would not apply, the
 * click leads to the form instead, which shows it before anything starts.
 */

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AuditDetail, AuditRunArgs, Capabilities, DomainSummary } from '../../electron/shared/ipc-types.js';
import { getReads } from '../lib/api-client.js';
import { rerunHref, rerunOptions } from '../lib/audit-state.js';
import { formatDate, getScoreColor } from '../lib/format.js';
import { useAsync, useHeld } from '../lib/hooks.js';
import { DEFAULTS, cliCommand, runArgs, timeLimit, type RunFormOptions } from '../lib/run-options.js';
import { trendLow } from '../lib/score-change.js';
import { OnePage, Unknown } from './AuditList.js';
import { nothingAudited } from './NothingAudited.js';
import { SiteTrend } from './SiteList.js';
import { UrlWords } from './UrlText.js';
import './history.css';

const MOST = 5;

/** The settings a run recorded: a stored audit has them beside its result */
const runOf = ({ audit, result }: Pick<AuditDetail, 'audit' | 'result'>) => result.run ?? audit.run ?? undefined;

/** The settings of a run over the defaults, and not over what the form remembers of other sites */
export function againOptions(detail: Pick<AuditDetail, 'audit' | 'result'>): RunFormOptions {
  const run = runOf(detail);
  const address = rerunHref(detail.audit.startUrl, { run });
  // Without a record only its kind is known, and one page is one page again
  const known = run ? rerunOptions(new URLSearchParams(address.split('?')[1])) : { crawl: detail.audit.crawl };
  return { ...DEFAULTS, ...known };
}

/** What a click does that is not the last run over again; null when there is nothing to say */
export function againNote(detail: Pick<AuditDetail, 'audit' | 'result'>): string | null {
  const run = runOf(detail);
  if (!run) return 'Its settings were not recorded: starts with the defaults';
  // All were first recorded together
  if (run.refresh === undefined) {
    return run.crawl
      ? 'Crawl-delay, time limit and checking links again were not recorded: these start at the defaults'
      : 'Checking links again was not recorded: starts at the default';
  }
  if (run.ignoreCrawlDelay) return 'It ignored the site\'s crawl-delay: opens the form, where that can be turned off';
  return null;
}

/** Whether it ran as long as it took, which an audit started here does not: said once, over the list */
export const hadNoLimit = (detail: Pick<AuditDetail, 'audit' | 'result'>): boolean => runOf(detail)?.maxDuration === null;

export function AuditAgain({ capabilities, onRun }: { capabilities: Capabilities | null; onRun: (url: string, options: Omit<AuditRunArgs, 'url'>) => void }) {
  const navigate = useNavigate();
  const [starting, setStarting] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const sites = useAsync(async () => (await getReads().listDomains()).slice(0, MOST), []);
  // The settings are read ahead, so a row can say that there are none
  const details = useAsync(async () => {
    const all = await Promise.all((sites.data ?? []).map(({ latest }) => getReads().getAuditDetail(latest.auditId).catch(() => null)));
    return new Map(all.flatMap((detail) => (detail ? [[detail.audit.auditId, detail] as const] : [])));
  }, [sites.data]);

  const again = async ({ latest: { auditId, startUrl } }: DomainSummary) => {
    setFailure(null);
    setStarting(auditId);
    try {
      const detail = details.data?.get(auditId) ?? (await getReads().getAuditDetail(auditId));
      if (!detail) throw new Error('That audit is no longer stored.');
      const { lost } = await getReads().getProjectSettings(auditId).catch(() => ({ lost: undefined }));
      // To ignore what the site asks for is a choice to make again, and to see
      if (lost?.length || runOf(detail)?.ignoreCrawlDelay) void navigate(rerunHref(startUrl, { ...detail.result, run: runOf(detail) }, false, auditId));
      else onRun(startUrl, runArgs(againOptions(detail), capabilities));
    } catch (cause) {
      setFailure(`The settings of the last run could not be read: ${cause instanceof Error ? cause.message : 'the read failed.'}`);
    } finally {
      setStarting(null);
    }
  };

  // With what its rows say: a line that came in later would push down the rows under it
  const held = useHeld(sites.data ? 'sites' : '', !details.data || details.loading || details.data.size === 0);
  if (!sites.data?.length || held) return null;
  const low = trendLow(sites.data.map(({ trend }) => trend));
  return (
    <section aria-labelledby="audit-again" className="max-w-[820px] mx-auto pb-10">
      <div className="flex flex-wrap items-baseline gap-x-3 mb-2">
        <h2 id="audit-again" className="text-sm font-semibold">Run again now</h2>
        <span className="text-sm text-[var(--color-text-secondary)]">one click starts it with the settings of the last run{[...details.data!.values()].some(hadNoLimit) && `, for up to ${timeLimit(DEFAULTS)}`}</span>
      </div>
      {failure && <p role="alert" className="mb-2 text-[13px] text-[var(--color-fail)]">{failure}</p>}
      <ul className="again-list">
        {sites.data.map((site) => {
          const { domain, latest } = site;
          const detail = details.data?.get(latest.auditId);
          const note = detail ? againNote(detail) : null;
          const score = nothingAudited(latest) ? null : latest.overallScore;
          return (
            <li key={domain}>
              <button
                type="button"
                className="again-row"
                disabled={starting !== null}
                title={detail && cliCommand(latest.startUrl, againOptions(detail), Infinity, null).join(' ')}
                onClick={() => void again(site)}
              >
                <span className="again-site">
                  <span className="sr-only">Run again now: </span>
                  <span className="truncate font-medium">{latest.crawl ? domain : <UrlWords url={latest.startUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')} />}</span>
                  {!latest.crawl && <OnePage />}
                </span>
                <span className="again-last">
                  <span className="figure">
                    {latest.pagesAudited.toLocaleString('en-US')} {latest.pagesAudited === 1 ? 'page' : 'pages'} · {formatDate(latest.startedAt)}
                  </span>
                  {note && <span className="block">{note}</span>}
                </span>
                <span className="again-trend"><SiteTrend domain={domain} points={site.trend} low={low} width={90} height={22} /></span>
                <span className="again-score figure font-medium" style={{ color: getScoreColor(score) }}>
                  <span className="sr-only">Score </span>
                  {score === null ? <Unknown words="none" /> : Math.round(score)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
