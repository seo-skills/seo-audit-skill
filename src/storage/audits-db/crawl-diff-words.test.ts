/** A redirect is not a break: what a comparison says of an address that stopped being a page. */
import { describe, expect, it } from 'vitest';
import type { PageState } from '../../site/page-record.js';
import { ISSUE_CHANGES, answerNow, issueChangeLabel, type PageChange, type PageComparison } from './crawl-diff-model.js';

const TO = 'https://x.test/new';

/** One page in full, and the same page as a row of the list */
function views(state: PageState, status: number | null, { to = null, final = status, error = null }: { to?: string | null; final?: number | null; error?: string | null } = {}) {
  const facts = [
    ...(state === 'redirect-loop' ? [{ fact: 'answer', label: 'Answer', before: 'answered', after: 'redirect loop' }] : []),
    ...(state === 'off-host' ? [{ fact: 'answer', label: 'Answer', before: 'answered', after: 'redirects to another site' }] : []),
    { fact: 'status', label: 'Status', before: 200, after: status },
    ...(to ? [{ fact: 'redirect', label: 'Redirects to', before: null, after: to }, { fact: 'finalStatus', label: 'Final status', before: 200, after: final }] : []),
  ];
  const shared = { url: 'https://x.test/old', presence: 'both', kinds: ['gone', 'status'], metrics: [], issues: [] };
  return [
    { ...shared, facts: facts.map((fact) => ({ ...fact, state: 'changed' })), after: { state, statusCode: status, redirectedTo: to, error } } as unknown as PageComparison,
    { ...shared, facts, statusBefore: 200, statusAfter: status } as unknown as PageChange,
  ];
}

describe('an address that stopped being a page', () => {
  it.each([
    ['redirect', 301, { to: TO, final: 200 }, `redirects to ${TO}`],
    ['audited', 302, { to: TO, final: 404 }, `redirects to ${TO}, which answers 404`],
    ['audited', 404, {}, 'answers 404'],
    ['audited', 503, {}, 'answers 503, a server error'],
    ['redirect-loop', 301, {}, 'redirects in a loop'],
    ['off-host', 301, { to: 'https://y.test/' }, 'redirects to another site, https://y.test/'],
  ] as const)('%s %i', (state, status, more, words) => {
    for (const page of views(state, status, more)) {
      expect(answerNow(page)).toBe(words);
      expect(issueChangeLabel('broken-page', page)).toBe(`On a changed address (it now ${words})`);
      expect(issueChangeLabel('gone', page)).toBe(`Gone (the address now ${words})`);
      expect(issueChangeLabel('resolved', page)).toBe('Resolved');
    }
  });

  it('says nothing of a page that is still one', () => {
    for (const page of views('audited', 200)) expect(answerNow({ ...page, kinds: ['title'] } as PageChange)).toBeNull();
  });

  it('calls neither kind a break where the answer differs from page to page', () => {
    for (const { label } of ISSUE_CHANGES) expect(label).not.toMatch(/brok/i);
  });
});
