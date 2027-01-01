/**
 * Collapsible section for a single category's rule results.
 */

import type { CategoryResult, RuleResult } from '../../src/types.js';
import type { RuleMetadata } from '../../electron/shared/ipc-types.js';
import { getScoreColor } from '../lib/format.js';
import { CATEGORY_NAMES } from '../lib/fixes.js';
import { checksOf, countChecks } from '../lib/checks.js';
import { issuePageHref, pageHref, pagesHref } from '../lib/page-links.js';
import { RuleCard } from './RuleCard.js';
import { Status } from './Status.js';
import { ScoreMeter } from './ScoreMeter.js';
import { hasCategoryScore } from '@core/scoring/category-score.js';

interface CategorySectionProps {
  category: CategoryResult;
  /** The checks to list, already filtered; the header still counts all of them */
  checks: RuleResult[];
  /** Held by the page: a jump to a check, a filter and Back all open sections */
  expanded: boolean;
  onToggle: () => void;
  ruleMetadata?: Record<string, RuleMetadata>;
  /** Pages are named on each check only when the audit has more than one */
  multiPage?: boolean;
  /** With their host, when it has pages of several */
  severalHosts?: boolean;
  /** Given on an audit that keeps its pages: each issue then links to the pages it is on */
  auditId?: string;
  /** The screen of a check's issue */
  issueHref?: (ruleId: string) => string;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function CategorySection({ category, checks, expanded, onToggle, ruleMetadata, multiPage = false, severalHosts = false, auditId, issueHref }: CategorySectionProps) {
  const scored = hasCategoryScore(category);
  const color = getScoreColor(scored ? category.score : null);
  const name = CATEGORY_NAMES[category.categoryId] ?? category.categoryId;

  const counts = countChecks(checksOf(category));

  if (checks.length === 0) return null;

  return (
    <section id={`category-${category.categoryId}`} className="mb-2 border border-[var(--color-border)] bg-[var(--color-bg-elevated)] scroll-mt-[calc(var(--header-height)+64px)]">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="w-full flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 px-4 py-3 text-left hover:bg-[var(--color-bg-hover)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-accent)]"
      >
        <span className="flex items-center gap-3 min-w-0">
          <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" className="shrink-0" style={{ transform: expanded ? 'rotate(90deg)' : undefined, transition: 'transform 160ms ease', color: 'var(--color-text-secondary)' }}>
            <path d="M3.5 2l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.4" />
          </svg>
          <span className="text-sm font-semibold truncate" style={{ color: 'var(--color-text)' }}>
            {name}
          </span>
          <span className="figure text-[13px] w-6 text-right" style={{ color }}>
            {scored ? Math.round(category.score) : '–'}
          </span>
          {scored ? <ScoreMeter value={category.score} score={Math.round(category.score)} label={`${name} score ${Math.round(category.score)}`} /> : <span className="text-[13px] text-[var(--color-text-muted)]">Not measured</span>}
        </span>
        <span className="ml-auto flex items-center gap-4 text-[13px] shrink-0">
          {counts.fail > 0 && <Status status="fail" word={plural(counts.fail, 'fail', 'fails')} />}
          {counts.warn > 0 && <Status status="warn" word={plural(counts.warn, 'warning', 'warnings')} />}
          {/* Passing is not news: it stays quiet, so the eye goes to what is wrong */}
          <span className="max-sm:hidden">
            <Status status="pass" word={plural(counts.pass, 'pass', 'passes')} />
          </span>
        </span>
        {/* What is wrong on one page and what is wrong on forty differ here only: said while the category is closed too */}
        {multiPage && (
          <span className="w-full pl-[22px] sm:text-right figure text-xs text-[var(--color-text-muted)]">
            Page by page: {plural(category.failCount, 'fail', 'fails')} · {plural(category.warnCount, 'warning', 'warnings')} · {plural(category.passCount, 'pass', 'passes')}
          </span>
        )}
      </button>

      {expanded && (
        <div className="border-t border-[var(--color-border)]">
          {checks.map((rule) => (
            <RuleCard key={rule.ruleId} rule={rule} metadata={ruleMetadata?.[rule.ruleId]} showPage={multiPage} withHost={severalHosts} issueHref={issueHref?.(rule.ruleId)} pagesHref={auditId && pagesHref(auditId, `issue=${rule.ruleId}`)} pageHref={auditId ? (url) => (multiPage && (rule.status === 'fail' || rule.status === 'warn') ? issuePageHref(auditId, rule.ruleId, url) : pageHref(auditId, url, { check: rule.ruleId })) : undefined} />
          ))}
        </div>
      )}
    </section>
  );
}
