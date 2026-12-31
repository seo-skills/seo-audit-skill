/**
 * The compare page for an audit that has nothing to compare against.
 *
 * Both transports answer such a read with no comparison, not with an error,
 * and the page took "no comparison" for "not loaded yet": it said
 * "Comparing…" for as long as it stayed open.
 *
 * Rendered to static markup in node, like the other component tests.
 */
import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { ComparisonView } from './ComparePage.js';
import type { AsyncState } from '../lib/hooks.js';
import type { StoredComparison } from '../../src/dashboard/contract.js';

function read(over: Partial<AsyncState<StoredComparison | null>> = {}): AsyncState<StoredComparison | null> {
  return { data: null, error: null, serverGone: false, stale: false, loading: false, reload: () => {}, ...over };
}

const draw = (comparison: AsyncState<StoredComparison | null>, against?: string) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(ComparisonView, { comparison, against })));

describe('compare page with no comparison to show', () => {
  it('says it is comparing while the read is running', () => {
    const html = draw(read({ loading: true }));
    expect(html).toContain('Comparing…');
    expect(html).not.toContain('Nothing to compare yet');
  });

  it('says there is nothing to compare yet once the read has answered with no comparison', () => {
    const html = draw(read());
    expect(html).toContain('Nothing to compare yet');
    expect(html).toContain('No audit of the same kind was stored before this one');
    expect(html).not.toContain('Comparing…');
    // A site with one audit is not an error: a heading, and nothing that interrupts
    expect(html).toMatch(/<h1[^>]*>Nothing to compare yet</);
    expect(html).not.toContain('role="alert"');
  });

  it('says the audit named to compare against is the one to choose again', () => {
    const html = draw(read(), '2026-11-30-zzz999');
    expect(html).toContain('Choose a stored audit of the same domain to compare against.');
    expect(html).not.toContain('Nothing to compare yet');
    expect(html).not.toContain('Comparing…');
  });

  it('keeps a failed read a failure, in the words it came with, and offers it again', () => {
    const html = draw(read({ error: 'database is locked' }));
    expect(html).toContain('Could not compare these audits');
    expect(html).toContain('role="alert"');
    expect(html).toContain('database is locked');
    expect(html).toContain('>Retry</button>');
    expect(html).not.toContain('Nothing to compare yet');
  });

  it('says when the audit does not exist', () => {
    const html = draw(read({ error: 'Audit 2026-12-01-abc123 not found', notFound: true }));
    expect(html).toContain('There is no such audit to compare');
    expect(html).toContain('Audit 2026-12-01-abc123 not found');
    expect(html).not.toContain('Nothing to compare yet');
  });
});
