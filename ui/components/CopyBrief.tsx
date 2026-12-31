/** A fix as plain text a developer can act on without opening the report, one press away */

import { useState } from 'react';
import { formatPoints, type Fix } from '../lib/fixes.js';

export function brief(fix: Fix, url: string): string {
  const page = fix.messageFrom ?? (fix.samples.length === 1 ? fix.samples[0]!.url : url);
  return [
    fix.headline,
    `What we saw: ${fix.message}`,
    `How to fix: ${fix.headline}${fix.rest ? `. ${fix.rest}` : ''}.`,
    `Check: ${fix.ruleId} (${fix.categoryName}) · ${fix.advisory ? 'advisory, not scored' : `${formatPoints(fix.points)} score points`}`,
    `Page: ${page}${fix.affectedPages > 1 ? ` (and ${(fix.affectedPages - 1).toLocaleString()} more)` : ''}`,
  ].join('\n');
}

/**
 * Copy, with its result said in place: the label swaps to "Copied" and a
 * check, softened by a short blur so the two words read as one change.
 */
export function CopyBrief({ fix, url }: { fix: Fix; /** The audit's, for an issue that names no page */ url: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(brief(fix, url));
      setState('done');
    } catch {
      setState('failed');
    }
    window.setTimeout(() => setState('idle'), 1500);
  };
  const label = state === 'done' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy for a developer';
  return (
    <button type="button" className="btn" onClick={() => void copy()} aria-live="polite">
      <span key={state} className="inline-flex items-center gap-1.5 copy-swap">
        {state === 'done' && (
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
            <path d="M2.5 6.5l2.2 2.2L9.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
        {label}
      </span>
    </button>
  );
}
