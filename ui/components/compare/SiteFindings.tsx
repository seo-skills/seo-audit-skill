/**
 * What changed about the site itself, once each: a URL in the sitemap that
 * redirects, a robots.txt that is gone. The checks behind these give every page
 * the same answer, so they are listed here and change no page below. Only
 * "Resolved" is green, and only what came or got worse red.
 */

import { Link } from 'react-router-dom';
import { SITE_FINDING_FATES, type SiteFindingChange, type SiteFindingSide } from '../../../src/storage/audits-db/crawl-diff-model.js';
import { sameWords } from '../../../src/rules/count.js';
import type { CrawlChanges } from '../../../electron/shared/ipc-types.js';
import { STAY, jumpTo } from '../../lib/navigation.js';
import { Status } from '../Status.js';
import { CHANGED_PAGES } from './ChangedPages.js';
import { Section, count } from './words.js';

/** The section's place on the screen, for what jumps to it */
export const SITE_FINDINGS = 'site-findings';

const COLORS: Partial<Record<SiteFindingChange['change'], string>> = {
  appeared: 'var(--color-fail)',
  worse: 'var(--color-fail)',
  'new-page': 'var(--color-fail)',
  resolved: 'var(--color-pass)',
};

const found = (side: SiteFindingSide | null): boolean => side?.status === 'fail' || side?.status === 'warn';

export function SiteFindings({ changes: { siteFindings } }: { changes: CrawlChanges }) {
  if (siteFindings.length === 0) return null;
  const same = siteFindings.filter(({ change, differs }) => change === 'stayed' && !differs);
  const hosts = new Set(siteFindings.flatMap((finding) => finding.hosts)).size > 1;
  const groups = SITE_FINDING_FATES.map(({ change, label }) => ({
    change,
    label: change === 'stayed' ? 'Still there, not the same' : label,
    findings: siteFindings.filter((finding) => finding.change === change && !same.includes(finding)),
  })).filter(({ findings }) => findings.length > 0);

  return (
    <Section
      id={SITE_FINDINGS}
      title="Site findings"
      note="About the sitemap, robots.txt and other things the site has one of. Each is listed once here, and no page counts as changed for it."
    >
      <div className="space-y-6">
        {groups.length === 0 && <p className="text-[13px] text-[var(--color-text-muted)]">None came, went or changed.</p>}
        {groups.map(({ change, label, findings }) => (
          <div key={change}>
            <h3 className="text-sm font-semibold" style={{ color: COLORS[change] ?? 'var(--color-text)' }}>
              {label} <span className="figure">{count(findings.length)}</span>
            </h3>
            <FindingList findings={findings} hosts={hosts} />
          </div>
        ))}
        {same.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm font-semibold">
              Still there <span className="figure">{count(same.length)}</span>
            </summary>
            <FindingList findings={same} hosts={hosts} />
          </details>
        )}
      </div>
    </Section>
  );
}

function FindingList({ findings, hosts }: { findings: readonly SiteFindingChange[]; /** More than one host was crawled, so each entry names its own */ hosts: boolean }) {
  return (
    <ul className="tbl mt-2 text-[13px]">
      {findings.map((finding) => (
        <Finding key={`${finding.ruleId} ${finding.hosts[0]}`} finding={finding} hosts={hosts} />
      ))}
    </ul>
  );
}

function Finding({ finding, hosts }: { finding: SiteFindingChange; hosts: boolean }) {
  const { before, after } = finding;
  // What is there now; for one that is gone, what was
  const shown = found(after) ? after : before;
  const earlier = finding.change === 'stayed' && before && !sameWords(before.message, after?.message) ? before.message : null;
  return (
    <li className="px-3 py-2 border-b border-[var(--color-border)] last:border-b-0">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-medium">{finding.ruleName}</span>
        <code className="text-xs text-[var(--color-text-muted)]">
          {finding.ruleId}
          {finding.advisory && ' · advisory'}
          {hosts && ` · ${finding.hosts.join(', ')}`}
        </code>
        <span className="ml-auto flex items-center gap-2">
          <Side side={before} />
          <span aria-hidden="true">→</span>
          <Side side={after} />
        </span>
      </div>
      {shown?.message && (
        <p className="mt-0.5 text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">
          {shown === before && <span className="text-[var(--color-text-muted)]">Before: </span>}
          {shown.message}
        </p>
      )}
      {earlier && (
        <p className="mt-0.5 text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">
          <span className="text-[var(--color-text-muted)]">Before: </span>
          {earlier}
        </p>
      )}
      {!found(after) && after?.message && (
        <p className="mt-0.5 text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">
          <span className="text-[var(--color-text-muted)]">Now: </span>
          {after.message}
        </p>
      )}
      {shown && shown.items.length > 0 && (
        <ul className="mt-1 font-mono text-xs leading-5" aria-label={`Named by ${finding.ruleName}`}>
          {shown.items.map(({ value, note }, index) => (
            <li key={index} className="[overflow-wrap:anywhere]">
              {value}
              {note && <span className="text-[var(--color-text-muted)]"> {note}</span>}
            </li>
          ))}
        </ul>
      )}
      <Link
        to={{ search: `?rule=${encodeURIComponent(finding.ruleId)}&all=1` }}
        state={STAY}
        onClick={(event) => {
          if (!event.metaKey && !event.ctrlKey && !event.shiftKey) jumpTo(CHANGED_PAGES);
        }}
        className="mt-1 inline-block text-xs text-[var(--color-text-muted)] underline underline-offset-[3px]"
      >
        The pages it is stored on: <span className="figure">{count(before?.pages ?? 0)} → {count(after?.pages ?? 0)}</span>
      </Link>
    </li>
  );
}

function Side({ side }: { side: SiteFindingSide | null }) {
  return side ? <Status status={side.status} /> : <span className="text-[var(--color-text-muted)]">Not crawled</span>;
}
