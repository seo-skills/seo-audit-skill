/** The source viewer in the panel: all of its state is kept in the panel's address */

import type { SourceView } from '../../lib/panel-address.js';
import { PageSource } from '../source/PageSource.js';
import type { Panel } from './usePanel.js';

export function SourceSlot({ panel, auditId, url, compareAuditId, view, expanded }: { panel: Panel; auditId: string; url: string; /** Null for this audit's version alone */ compareAuditId: string | null; view: SourceView; expanded: boolean }) {
  const { params, set } = panel;
  // The rendered page has a text too: `source=text&document=rendered`
  const rendered = view === 'rendered' || params.get('document') === 'rendered';
  const renderedAs = view === 'text' ? 'text' : 'html';
  const show = (next: SourceView, as: 'html' | 'text') => ({
    source: next === 'rendered' ? (as === 'text' ? null : 'rendered') : next === 'text' ? null : next,
    document: next === 'rendered' && as === 'text' ? 'rendered' : null,
  });
  const shown = rendered ? 'rendered' : view;
  return (
    <PageSource
      auditId={auditId}
      url={url}
      compareAuditId={compareAuditId}
      view={shown}
      expanded={expanded}
      settings={{ raw: params.get('raw') === '1', query: params.get('find') ?? '', renderedAs: rendered ? renderedAs : 'html' }}
      onSettings={(next) => set({ raw: next.raw ? '1' : null, find: next.query || null, ...show(shown, next.renderedAs) })}
      onChange={(next) => set({ section: 'source', against: next.compareAuditId ?? 'none', ...show(next.view, rendered ? renderedAs : 'html') })}
    />
  );
}
