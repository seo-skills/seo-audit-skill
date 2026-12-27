/**
 * The resource summary is built on both audit paths from what the render
 * returned, so a field the fetcher reports cannot be dropped by one of them.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Auditor } from '../audit/auditor.js';
import type { PlaywrightFetchResult } from '../crawler/playwright-fetcher.js';
import type { StoredResources } from './resources.js';
import '../rules/loader.js';

const page = (link: string) =>
  `<!doctype html><html lang="en"><head><title>Ledger fixture</title></head><body><p>Text</p><a href="${link}">Next</a></body></html>`;

let origin = '';
let home = '';
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(page(req.url === '/' ? '/b' : '/'));
});

/** A Playwright-shaped render with a ledger and one uncached script */
const render = async (url: string): Promise<PlaywrightFetchResult> => ({
  html: page('/b'),
  statusCode: 200,
  responseTime: 50,
  cwv: {},
  assets: [
    {
      url: `${origin}/app.js`,
      resourceType: 'script',
      statusCode: 200,
      headers: {},
      redirectChain: [],
      redirectLoop: false,
      transferBytes: 5_000,
      decodedBytes: 20_000,
      protocol: 'http/1.1',
    },
  ],
  resourceLedger: {
    totals: { requests: 2, transferBytes: 6_000, decodedBytes: 22_000 },
    byType: { document: { requests: 1, transferBytes: 1_000, decodedBytes: 2_000 }, script: { requests: 1, transferBytes: 5_000, decodedBytes: 20_000 } },
    failedRequests: 0,
    origins: [origin],
    document: { url, transferBytes: 1_000, decodedBytes: 2_000, protocol: 'http/1.1' },
    rows: 1,
    droppedRows: 0,
  },
});

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-resources-'));
  process.env['SEOMATOR_HOME'] = home;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
  rmSync(home, { recursive: true, force: true });
});

describe('extras.resources', () => {
  it('is built for a single-page audit', async () => {
    const result = await new Auditor({ measureCwv: true, categories: ['perf'], browserFetcher: render }).audit(`${origin}/`);
    const resources = result.extras?.resources as StoredResources;
    expect(resources).toMatchObject({ pages: 1, totals: { requests: 2, transferBytes: 6_000 } });
    expect(resources.flagged.map((f) => f.url)).toEqual([`${origin}/app.js`]);
  }, 30_000);

  it('is built for a crawl, with a row per page and shared files listed once', async () => {
    const result = await new Auditor({ measureCwv: true, categories: ['perf'], browserFetcher: render }).auditWithCrawl(`${origin}/`, 2, 1);
    const resources = result.extras?.resources as StoredResources;
    expect(resources.pages).toBe(2);
    expect(resources.totals.requests).toBe(4);
    expect(resources.pageTotals).toHaveLength(2);
    expect(resources.flagged).toHaveLength(1);
    expect(resources.flagged[0].pages).toBe(2);
  }, 30_000);
});
