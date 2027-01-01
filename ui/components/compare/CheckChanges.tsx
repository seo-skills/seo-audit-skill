/** Each check by its worst result on the site: what regressed, improved, came or went */

import type { RuleChange, StoredComparison } from '../../../electron/shared/ipc-types.js';
import { issueNameOf } from '../../lib/fixes.js';

type Rules = StoredComparison['rules'];

/** Better only because its pages were not seen is no improvement, and neither is what only the measurement moved, better or worse */
const split = ({ regressed, improved }: Rules, measured: ReadonlySet<string>) => {
  const site = ({ ruleId }: RuleChange) => !measured.has(ruleId);
  return {
    worse: regressed.filter(site),
    fixed: improved.filter((change) => change.fixed !== false && site(change)),
    unseen: improved.filter((change) => change.fixed === false),
    differently: [...regressed, ...improved.filter(({ fixed }) => fixed !== false)].filter((change) => !site(change)),
  };
};
const NONE: ReadonlySet<string> = new Set();

/** For its closed row: "9 checks: 3 worse, 6 better" */
export function checksAnswer(rules: Rules, measured = NONE): string {
  const { worse, fixed, unseen, differently } = split(rules, measured);
  const parts: Array<[number, string]> = [
    [worse.length, 'worse'],
    [fixed.length, 'better'],
    [differently.length, 'only measured differently'],
    [unseen.length, 'not seen this time'],
    [rules.added.length, 'new in this audit'],
    [rules.removed.length, 'no longer measured'],
  ];
  const all = parts.reduce((sum, [n]) => sum + n, 0);
  if (all === 0) return 'none';
  return `${all} ${all === 1 ? 'check' : 'checks'}: ${parts.filter(([n]) => n > 0).map(([n, words]) => `${n} ${words}`).join(', ')}`;
}

export function CheckChanges({ rules, measured = NONE, muted }: { rules: Rules; /** Rules that only the measurement moved */ measured?: ReadonlySet<string>; /** The two do not compare: no list is green or red */ muted: boolean }) {
  const { worse, fixed, unseen, differently } = split(rules, measured);
  return (
    <div className="space-y-6">
      <p className="text-[13px] text-[var(--color-text-secondary)] max-w-[80ch]">
        Each check by its worst result on the site. A check that still fails somewhere is not listed, however many pages moved: those are under Issues that moved.
      </p>
      <RuleChangeList title="Regressed" tone={muted ? 'muted' : 'fail'} changes={worse} />
      <RuleChangeList title="Improved" tone={muted ? 'muted' : 'pass'} changes={fixed} earlier />
      <RuleChangeList title="Only measured differently" tone="muted" changes={differently} note="The HTML of the pages is the same in both audits. Neither fixed nor worse." />
      <RuleChangeList
        title="Not seen this time, not fixed"
        tone="muted"
        changes={unseen}
        earlier
        note="The pages that had these are gone, show no page now, were not crawled or were not measured this time."
      />
      <RuleChangeList title="New in this audit" tone="muted" changes={rules.added} />
      <RuleChangeList title="No longer measured" tone="muted" changes={rules.removed} note="Neither fixed nor worse." />
      {rules.regressed.length + rules.improved.length + rules.added.length + rules.removed.length === 0 && (
        <p className="text-[13px] text-[var(--color-text-muted)]">No rule changed status between these two audits.</p>
      )}
    </div>
  );
}

function RuleChangeList({
  title,
  tone,
  changes,
  note,
  earlier = false,
}: {
  title: string;
  tone: 'pass' | 'fail' | 'muted';
  changes: RuleChange[];
  note?: string;
  /** The messages are what the earlier audit found, so they are said to be */
  earlier?: boolean;
}) {
  if (changes.length === 0) return null;

  const color = tone === 'pass' ? 'var(--color-pass)' : tone === 'fail' ? 'var(--color-fail)' : 'var(--color-text)';

  return (
    <div>
      <h3 className="text-sm font-semibold" style={{ color }}>
        {title} ({changes.length})
      </h3>
      {note && <p className="text-[13px] text-[var(--color-text-secondary)]">{note}</p>}
      <ul className="tbl mt-2 text-[13px]">
        {changes.map((change) => (
          <li key={change.ruleId} className="px-3 py-2 border-b border-[var(--color-border)] last:border-b-0">
            <div className="flex items-baseline gap-x-3 gap-y-1 flex-wrap">
              <span className="font-medium" title={change.ruleName}>{issueNameOf(change)}</span>
              <code className="text-xs text-[var(--color-text-muted)]">{change.ruleId}</code>
              <span className="text-xs text-[var(--color-text-muted)]">
                {change.from ?? '—'} → {change.to ?? '—'}
                {change.totalPages > 1 && change.affectedPages > 0 && ` · ${change.affectedPages} of ${change.totalPages} pages`}
              </span>
            </div>
            {(change.whyNotMeasured ?? change.message) && (
              <p className="mt-0.5 text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">
                {earlier && !change.whyNotMeasured && <span className="text-[var(--color-text-muted)]">Before: </span>}
                {change.whyNotMeasured ?? change.message}
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
