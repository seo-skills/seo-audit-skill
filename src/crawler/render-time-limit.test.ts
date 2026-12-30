import { spawnSync } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Auditor } from '../audit/auditor.js';
import type { AuditResult, RuleResult } from '../types.js';
import { closeBrowser, initBrowser } from './playwright-fetcher.js';
import { allResults } from '../testing/test-results.js';

/**
 * A real browser on pages that never let a render finish. Before the render
 * had a limit of its own, the page in an endless script loop held the whole
 * crawl for good.
 */

/** Navigation timeout; the render limit is this plus ten seconds, its floor */
const TIMEOUT_MS = 5_000;
const LIMIT_MS = TIMEOUT_MS + 10_000;
/** For the limit, the browser's start and end, and a busy machine */
const TEST_TIMEOUT_MS = 90_000;

const available = await initBrowser().then(
  () => true,
  () => false
);
await closeBrowser();

const doc = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><title>${title}</title></head><body><h1>${title}</h1><p>Some text.</p>${body}</body></html>`;

const PAGES: Record<string, string> = {
  '/': doc('Home', ['/loops', '/waits', '/normal-1', '/normal-2'].map((path) => `<a href="${path}">${path}</a>`).join(' ')),
  '/loops': doc('Loops', `<script>addEventListener('load', () => setTimeout(() => { while (true) {} }, 50))</script>`),
  '/waits': doc('Waits', '<img src="/never.png" alt="never" width="10" height="10">'),
  '/normal-1': doc('Normal one', ''),
  '/normal-2': doc('Normal two', ''),
};

const server = http.createServer((request, response) => {
  if (request.url === '/never.png') {
    // Headers and a first byte, then nothing: a request that never ends
    response.writeHead(200, { 'content-type': 'image/png' });
    response.write(' ');
    return;
  }
  const page = PAGES[request.url ?? ''];
  response.writeHead(page ? 200 : 404, { 'content-type': 'text/html' });
  response.end(page ?? doc('Not found', ''));
});
let origin = '';

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await closeBrowser();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

/** Browsers this process started that are still running */
function browsersLeft(): string[] {
  const { stdout } = spawnSync('ps', ['-axo', 'ppid=,stat=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return stdout.split('\n').filter((row) => {
    const [ppid, stat] = row.trim().split(/\s+/);
    return ppid === String(process.pid) && !stat?.startsWith('Z') && row.includes('--remote-debugging-pipe');
  });
}

/** One rule's result on each page, by path */
function byPath(result: AuditResult, ruleId: string): Record<string, RuleResult> {
  const results = allResults(result).filter((r) => r.ruleId === ruleId);
  return Object.fromEntries(results.map((r) => [new URL(r.details?.['pageUrl'] as string).pathname, r]));
}

const auditor = () =>
  new Auditor({
    measureCwv: true,
    timeout: TIMEOUT_MS,
    renderTimeoutMs: LIMIT_MS,
    categories: ['core', 'perf', 'js'],
    externalLinks: { enabled: false },
  });

const STOPPED = 'The browser render was stopped at its 15 s limit while reading the rendered HTML';
const NOT_LOADED = 'The page did not finish loading in the browser within 5 s; still waiting for image';

describe.skipIf(!available)('a render that never finishes', () => {
  it(
    'is stopped, reported and left out, and the rest of the crawl is measured',
    async () => {
      const result = await auditor().auditWithCrawl(`${origin}/`, 10, 2);

      expect(result.coverage).toMatchObject({ attempted: 5, measured: 5, notRendered: 2, renderTimeLimited: 1 });
      expect(result.coverage?.notRenderedSample).toEqual(
        expect.arrayContaining([
          { url: `${origin}/loops`, problem: STOPPED },
          { url: `${origin}/waits`, problem: `${NOT_LOADED} ${origin}/never.png` },
        ])
      );

      // A rule that needs the render: no reading on the two, a reading on the others
      const rendered = byPath(result, 'js-rendered-title');
      expect(rendered['/loops']).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', weight: 0, message: STOPPED });
      expect(rendered['/waits']).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', weight: 0, message: `${NOT_LOADED} ${origin}/never.png` });
      for (const path of ['/', '/normal-1', '/normal-2']) expect(rendered[path]?.status).toBe('pass');

      // A rule that reads the fetched HTML is scored on every page
      const titles = byPath(result, 'core-title-present');
      for (const path of Object.keys(PAGES)) expect(titles[path]?.status).toBe('pass');

      if (process.platform !== 'win32') expect(browsersLeft()).toEqual([]);
    },
    TEST_TIMEOUT_MS
  );

  it(
    'does not hold a single-page audit',
    async () => {
      const started = Date.now();
      const result = await auditor().audit(`${origin}/loops`);

      expect(Date.now() - started).toBeLessThan(LIMIT_MS + 20_000);
      expect(result.coverage).toMatchObject({ notRendered: 1, renderTimeLimited: 1 });
      expect(byPath(result, 'core-title-present')['/loops']?.status).toBe('pass');
      if (process.platform !== 'win32') expect(browsersLeft()).toEqual([]);
    },
    TEST_TIMEOUT_MS
  );
});
