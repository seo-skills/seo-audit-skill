/**
 * A check over a site's audits, as the sparkline, the chart and the tables
 * read it: which readings may be joined by a line, and what a number is
 * compared with. "No reading" stays null all the way: it is a gap, never 0.
 */

import type { HistoryAudit, RuleHistoryDto, RuleHistoryRow } from '../../electron/shared/ipc-types.js';
import { issueNameOf } from './fixes.js';

export interface Reading {
  audit: HistoryAudit;
  /** Pages with a fail or a warning; null when nothing was measured */
  affected: number | null;
  fail: number | null;
  warn: number | null;
  checked: number | null;
  share: number | null;
}

export const readingsOf = (history: Pick<RuleHistoryDto, 'audits'>, rule: RuleHistoryRow): Reading[] =>
  history.audits.map((audit, index) => {
    const [fail, warn] = [rule.fail[index] ?? null, rule.warn[index] ?? null];
    return {
      audit, fail, warn,
      affected: fail === null && warn === null ? null : (fail ?? 0) + (warn ?? 0),
      checked: rule.checked[index] ?? null,
      share: rule.share[index] ?? null,
    };
  });

/**
 * Its numbers are of another measure than those of the audit before: other
 * settings, or another scoring model. Not said of an interrupted audit, which
 * is held against nothing and has a mark of its own.
 */
export const apart = ({ partial, since }: HistoryAudit): boolean => !partial && since !== null && (!since.comparable || since.scoringModelChanged);

/** In a few words, why */
export function whyApart({ since }: HistoryAudit): string {
  if (!since) return '';
  const material = since.runDifferences.filter((one) => one.material).map((one) => `${one.option}: ${one.previous} → ${one.current}`);
  const model = `scoring model: ${since.scoringVersions.previous ?? 'not recorded'} → ${since.scoringVersions.current ?? 'not recorded'}`;
  if (since.scoringModelChanged && !material.some((one) => one.startsWith('scoring model'))) material.push(model);
  return material.join(', ') || since.notices.find((notice) => notice.material)?.message || 'the two audits do not compare';
}

/**
 * The audits a later one was not held against, because they read far less of
 * the site than it did: those between it and the one it is held against. The
 * last audit decides first, then the one it is held against, and so on back.
 */
export function passedOver(audits: ReadonlyArray<Pick<HistoryAudit, 'auditId' | 'partial' | 'since'>>): Set<string> {
  const found = new Set<string>();
  let at = audits.length - 1;
  while (at > 0) {
    const against = audits[at]!.since?.auditId;
    const to = against === undefined ? -1 : audits.findIndex(({ auditId }) => auditId === against);
    if (to < 0 || to >= at) break;
    for (const one of audits.slice(to + 1, at)) if (!one.partial) found.add(one.auditId);
    at = to;
  }
  return found;
}

/**
 * The readings a line joins, as indexes. It breaks at a gap and where two
 * audits do not compare. An interrupted audit is in none, nor is one that was
 * passed over: each read a part of the site, so the line goes from the audit
 * before it to the next.
 */
export function joined(readings: readonly Reading[]): number[][] {
  const runs: number[][] = [[]];
  const left = passedOver(readings.map(({ audit }) => audit));
  readings.forEach(({ audit, affected }, index) => {
    if (audit.partial || left.has(audit.auditId)) return;
    if (affected === null || apart(audit)) runs.push([]);
    if (affected !== null) runs.at(-1)!.push(index);
  });
  return runs.filter((run) => run.length > 0);
}

/** The reading an audit is held against: of the last completed audit before it. Null when there is none, or it has no number. */
export function before(readings: readonly Reading[], index: number): Reading | null {
  const since = readings[index]?.audit.since;
  const found = since && readings.find(({ audit }) => audit.auditId === since.auditId);
  return found && found.affected !== null ? found : null;
}

const pages = (value: number | null) => (value === null ? 'no reading' : value.toLocaleString('en-US'));

/** The sparkline read aloud */
export function spoken(readings: readonly Reading[]): string {
  const left = passedOver(readings.map(({ audit }) => audit));
  return readings.map(({ audit, affected }) => `${pages(affected)}${audit.partial ? ' (interrupted)' : left.has(audit.auditId) ? ' (read far less of the site)' : ''}`).join(', ');
}

/** The top of a scale: a round number over the most, and one whose half is a whole number of pages */
export function ceiling(most: number): number {
  if (most <= 0) return 4;
  const power = 10 ** Math.floor(Math.log10(most));
  return (power === 1 ? [2, 4, 6, 10] : [1, 2, 4, 5, 10]).map((step) => step * power).find((step) => step >= most)!;
}

/** Why there is no number */
export const noReading = ({ checked }: Reading): string => (checked === null ? 'This audit did not run the check' : 'It could measure no page');

export type HistorySort = 'now' | 'before' | 'change' | 'share' | 'name';

export interface HistoryLine {
  rule: RuleHistoryRow;
  readings: Reading[];
  now: Reading;
  before: Reading | null;
  /** Null unless both audits have a number, and for an interrupted one: a part of the site is not fewer pages */
  change: number | null;
}

/** Every check with its last reading and the one that is held against */
export const historyLines = (history: RuleHistoryDto): HistoryLine[] =>
  history.rules.map((rule) => {
    const readings = readingsOf(history, rule);
    const now = readings.at(-1)!;
    const last = before(readings, readings.length - 1);
    return { rule, readings, now, before: last, change: now.affected === null || last === null || now.audit.partial ? null : now.affected - last.affected! };
  });

/** Lines in the order asked for; a line without the number comes last either way */
export function sortLines(lines: readonly HistoryLine[], sort: string): HistoryLine[] {
  const by = sort.replace(/^-/, '') as HistorySort;
  const sign = sort.startsWith('-') ? -1 : 1;
  const value = (line: HistoryLine): number | null => (by === 'before' ? (line.before?.affected ?? null) : by === 'change' ? line.change : by === 'share' ? line.now.share : line.now.affected);
  const byName = (a: HistoryLine, b: HistoryLine) => issueNameOf(a.rule).localeCompare(issueNameOf(b.rule));
  return [...lines].sort((a, b) => {
    if (by === 'name') return sign * byName(a, b);
    const [x, y] = [value(a), value(b)];
    if (x === null || y === null) return Number(x === null) - Number(y === null) || byName(a, b);
    return sign * (x - y) || byName(a, b);
  });
}

/** "+29", "−41" or "0", with the minus sign numbers are set with */
export const signed = (value: number): string => (value === 0 ? '0' : `${value > 0 ? '+' : '−'}${Math.abs(value).toLocaleString('en-US')}`);
