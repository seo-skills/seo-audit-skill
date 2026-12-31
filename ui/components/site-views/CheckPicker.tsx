/** Which check, or which category of checks, a view counts */

import { CATEGORY_NAMES, issueNameOf } from '../../lib/fixes.js';
import { count } from '../compare/words.js';
import { Menu } from '../Menu.js';
import type { AuditCheck } from './AuditScreen.js';

const onPages = (check: AuditCheck) => check.fail + check.warn;

/** Checks with an issue, the widest first */
export const withIssue = (checks: readonly AuditCheck[]): AuditCheck[] => checks.filter((check) => onPages(check) > 0).sort((a, b) => onPages(b) - onPages(a) || (a.ruleId < b.ruleId ? -1 : 1));

/**
 * Checks worth asking "where" about: on a part of the pages, not on nearly all
 * of them and not on a handful, failures before warnings.
 */
export function worthPlacing(checks: readonly AuditCheck[], most = 5): AuditCheck[] {
  return withIssue(checks)
    .filter((check) => !check.advisory && onPages(check) >= Math.min(5, check.checked) && onPages(check) <= check.checked * 0.6)
    .sort((a, b) => Number(b.fail > 0) - Number(a.fail > 0) || onPages(b) - onPages(a))
    .slice(0, most);
}

export function CheckPicker({
  checks,
  check,
  category,
  every,
  onPick,
}: {
  checks: readonly AuditCheck[];
  /** A check's id */
  check: string | null;
  category: string | null;
  /** The choice of no check; without it, one has to be chosen */
  every?: string;
  onPick: (next: { check: string | null; category: string | null }) => void;
}) {
  const having = withIssue(checks);
  const categories = [...new Set(having.map(({ categoryId }) => categoryId))].sort((a, b) => (CATEGORY_NAMES[a] ?? a).localeCompare(CATEGORY_NAMES[b] ?? b));
  const own = checks.find(({ ruleId }) => ruleId === check);
  const chosen = check ? (own ? issueNameOf(own) : check) : (every ?? 'Choose a check');
  return (
    <>
      <Menu
        label={`Check ${chosen}`}
        align="left"
        filter="Find a check"
        button={
          <>
            <span className="text-[var(--color-text-muted)]">Check</span>{' '}
            <span className="truncate max-w-[260px] leading-normal">{chosen}</span>
            <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
              <path d="M2 4l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" />
            </svg>
          </>
        }
        items={[
          ...(every ? [{ label: every, checked: check === null, onSelect: () => onPick({ check: null, category }) }] : []),
          ...having
            .filter(({ categoryId }) => category === null || categoryId === category)
            .map((one) => ({
              id: one.ruleId,
              label: issueNameOf(one),
              also: `${one.ruleName} · ${one.ruleId}`,
              hint: count(onPages(one)),
              checked: one.ruleId === check,
              onSelect: () => onPick({ check: one.ruleId, category }),
            })),
        ]}
      />
      <select className="field max-w-[220px] h-8" aria-label="Category" value={category ?? ''} onChange={(event) => onPick({ check: null, category: event.target.value || null })}>
        <option value="">All categories</option>
        {categories.map((id) => (
          <option key={id} value={id}>
            {CATEGORY_NAMES[id] ?? id}
          </option>
        ))}
      </select>
    </>
  );
}
