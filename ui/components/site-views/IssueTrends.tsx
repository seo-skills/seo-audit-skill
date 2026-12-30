/**
 * Each check of a report over the site's audits. The report asks once for all
 * of them, and every list of checks under `<IssueTrends>` takes its own from
 * that answer: a list of 200 checks is still one read.
 */

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { getReads } from '../../lib/api-client.js';
import { useAsync } from '../../lib/hooks.js';
import { readingsOf, type Reading } from '../../lib/issue-history.js';
import { duplicatesHref, foldersHref, historyHref } from '../../lib/site-view-links.js';
import { DUPLICATE_KINDS } from '../../../src/storage/audits-db/site-views-model.js';
import type { RuleHistoryDto } from '../../../electron/shared/ipc-types.js';
import { Sparkline } from './Sparkline.js';

/** Audits in a sparkline */
export const TREND_AUDITS = 10;

interface Trends {
  auditId: string;
  /** It read more than one page, so its issues are somewhere */
  crawl: boolean;
  /** False until there are two audits to draw a line between */
  drawn: boolean;
  of: (ruleId: string) => Reading[] | null;
}

const Context = createContext<Trends | null>(null);

/** Null outside a report */
export const useIssueTrends = (): Trends | null => useContext(Context);

/** The read behind it. Not while the audit runs: its few pages are no reading of the site. */
export const useIssueHistory = (auditId: string, ready = true) =>
  useAsync(() => (ready ? getReads().getRuleHistory({ auditId, limit: TREND_AUDITS }) : Promise.resolve(null)), [auditId, ready]);

export function IssueTrends({ auditId, crawl, history, children }: { auditId: string; crawl: boolean; history: RuleHistoryDto | null; children: ReactNode }) {
  const trends = useMemo((): Trends => {
    const rules = new Map(history?.rules.map((rule) => [rule.ruleId, rule]));
    return {
      auditId,
      crawl,
      drawn: (history?.audits.length ?? 0) > 1,
      of: (ruleId) => {
        const rule = rules.get(ruleId);
        return rule ? readingsOf(history!, rule) : null;
      },
    };
  }, [auditId, crawl, history]);
  return <Context value={trends}>{children}</Context>;
}

/** A check's sparkline, which leads to its history. Nothing for a check that never had an issue, or on a first audit. */
export function IssueTrend({ ruleId, name, width }: { ruleId: string; name: string; width?: number }) {
  const trends = useIssueTrends();
  const readings = trends?.drawn ? trends.of(ruleId) : null;
  if (!readings || !readings.some(({ affected }) => affected)) return null;
  return (
    <Link
      to={historyHref(trends!.auditId, ruleId)}
      className="trend-link"
      title={`${name}: pages with it over ${readings.length} audits. Open its history.`}
      // A row that opens on a press is not opened by the way out of it
      onClick={(event) => event.stopPropagation()}
    >
      <span className="sr-only">History of {name}. </span>
      <Sparkline readings={readings} width={width} />
    </Link>
  );
}

export interface IssueLink {
  to: string;
  label: string;
}

/** Where a check's other views are: by folder, its duplicate groups, its history */
export function issueLinks(trends: Pick<Trends, 'auditId' | 'crawl'> | null, ruleId: string): IssueLink[] {
  if (!trends) return [];
  const kind = DUPLICATE_KINDS.find((one) => one.ruleId === ruleId)?.kind;
  return [
    ...(trends.crawl ? [{ to: foldersHref(trends.auditId, { check: ruleId }), label: 'Where is this?' }] : []),
    ...(trends.crawl && kind ? [{ to: duplicatesHref(trends.auditId, { kind }), label: 'Groups of duplicates' }] : []),
    { to: historyHref(trends.auditId, ruleId), label: 'Its history' },
  ];
}
