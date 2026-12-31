/**
 * perf-download-weight on a page no browser loaded: the 2 MB Googlebot reads of
 * a script or stylesheet is judged from the sizes the run asked for itself.
 */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditContext, FileAnswer, PageFile } from '../../types.js';
import { downloadWeightRule as rule } from './download-weight.js';

const MB = 1024 * 1024;
const kindOf = (url: string): PageFile['kind'] => (url.endsWith('.css') ? 'style' : url.endsWith('.js') ? 'script' : 'image');

function page(sizes: Record<string, number | null>, more: Partial<AuditContext> = {}): AuditContext {
  const files = Object.keys(sizes).map((name): PageFile => ({ url: `https://example.com/${name}`, kind: kindOf(name) }));
  const results = new Map(
    Object.entries(sizes).map(([name, bytes]): [string, FileAnswer] => {
      const url = `https://example.com/${name}`;
      return [url, { url, check: 'ok', status: 200, bytes, transferBytes: null, contentType: null, redirectsTo: null, redirects: 0, redirectStatus: null, reason: null }];
    })
  );
  return createTestContext('<p>x</p>', { files, fileCheck: { results }, ...more });
}

describe('perf-download-weight without a render', () => {
  it('warns about a stylesheet or script over 2 MB, largest first', async () => {
    const result = await rule.run(page({ 'site.css': 3 * MB, 'app.js': 2 * MB + 1, 'small.css': 2 * MB }));
    expect(result.status).toBe('warn');
    expect(result.message).toContain('2 files are over 2 MB decoded');
    expect(result.details).toMatchObject({ filesChecked: 3, oversized: [{ url: 'https://example.com/site.css', decodedBytes: 3 * MB }, { url: 'https://example.com/app.js' }] });
    // The totals are a render's to know: no number stands in for them
    expect(result.details).not.toHaveProperty('transferBytes');
  });

  it('does not hold images to that limit, nor a file of unknown size', async () => {
    expect((await rule.run(page({ 'photo.png': 9 * MB, 'app.js': null }))).status).toBe('not-measured');
  });

  it('is still not measured when no file is too large, and says what was checked', async () => {
    const result = await rule.run(page({ 'site.css': 1000 }));
    expect(result).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
    expect(result.message).toContain('--render');
    expect(result.message).toContain('none is over 2 MB decoded');
    expect(await rule.run(createTestContext('<p>x</p>'))).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
  });

  it('says why when a render was asked for and failed', async () => {
    const renderProblem = { message: 'The browser timed out' } as unknown as AuditContext['renderProblem'];
    expect(await rule.run(page({}, { renderProblem }))).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', message: 'The browser timed out' });
  });
});
