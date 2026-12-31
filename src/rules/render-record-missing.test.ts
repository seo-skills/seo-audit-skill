/**
 * A page that was rendered by an engine that did not record what a rule reads
 * was told to "run with --cwv", which it had, or that it was not rendered.
 */
import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import './loader.js';
import { getRuleById } from './registry.js';
import type { AuditContext } from '../types.js';

const RULES = [
  'js-console-errors', 'js-failed-requests', 'perf-asset-cache-policy', 'perf-asset-compression', 'perf-image-encoding',
  'redirect-resource-broken', 'redirect-resource-chain', 'redirect-resource-loop', 'perf-unused-js', 'perf-unused-css',
  'perf-download-weight', 'perf-preconnect-unused', 'perf-private-static-cache',
];
const page = (renderedHtml?: string): AuditContext =>
  ({ url: 'https://e.com/', html: '<p>', $: cheerio.load('<p>'), headers: {}, statusCode: 200, links: [], images: [], renderedHtml }) as unknown as AuditContext;

describe.each(RULES)('%s without what it reads', (id) => {
  it('does not name a flag when the page was rendered', async () => {
    const result = await getRuleById(id)!.run(page('<p>'));
    expect(result.status).toBe('not-measured');
    expect(result.message).toMatch(/did not record .+: not available in the desktop app's renderer$/);
    expect(result.message).not.toMatch(/--|not rendered/);
  });
});

it('a page that was not rendered is still told how to get one', async () => {
  expect((await getRuleById('js-console-errors')!.run(page())).message).toContain('run with --render');
  expect((await getRuleById('perf-image-encoding')!.run(page())).message).toContain('page was not rendered');
});
