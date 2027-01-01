/**
 * Every script and stylesheet of a crawl is asked for once, with its size, and
 * one nobody asked for says why instead of reading as fine.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { Auditor, type AuditorOptions } from '../audit/auditor.js';
import { FILE_RULES } from '../audit/run-files.js';
import { listAuditFiles } from '../dashboard/files.js';
import { AuditWriter } from '../storage/audit-writer.js';
import { findInterrupted, RunJournal } from '../storage/run-journal.js';
import { tempDatabase } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { coverageLine } from '../reporters/coverage-line.js';
import type { AssetInfo, AuditContext, UrlInfo } from '../types.js';
import { answerOfBrowser, answerOfInfo, checkFiles } from './file-checks.js';
import { OUT_OF_BUDGET } from './file-words.js';
import { resourceRequests } from './resource-requests.js';
import { FileRecords, formatOf } from './file-records.js';

let server: http.Server;
let base: string;
let asked: string[];
const PAGES = 5;
const CSS = Buffer.from('body { color: #111 }\n'.repeat(500));

beforeEach(async () => {
  asked = [];
  server = http.createServer((req, res) => {
    const path = req.url!;
    asked.push(`${req.method} ${path}`);
    const send = (status: number, type: string, body: string | Buffer = '', headers: Record<string, string | number> = {}) => void res.writeHead(status, { 'content-type': type, ...headers }).end(req.method === 'HEAD' ? undefined : body);
    if (path === '/robots.txt') return send(200, 'text/plain', 'User-agent: *\nDisallow: /private/');
    if (path === '/site.css') return send(200, 'text/css', gzipSync(CSS), { 'content-encoding': 'gzip' });
    if (path === '/old.js') return send(301, 'text/plain', '', { location: '/new.js' });
    if (path === '/new.js') return send(200, 'text/javascript', 'let a = 1;', { 'content-length': 10 });
    if (path === '/private/x.js') return send(200, 'text/javascript', 'x');
    if (path === '/pic.png') return send(200, 'image/png', Buffer.alloc(900), { 'content-length': 900 });
    const n = path === '/' ? 0 : Number(/^\/p(\d)$/.exec(path)?.[1] ?? NaN);
    if (!(n < PAGES)) return send(404, 'text/plain', 'gone');
    const links = Array.from({ length: PAGES }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join('');
    const own = n === 1 ? '<script src="/gone.js"></script><script src="/private/x.js"></script>' : '';
    send(
      200, 'text/html',
      `<!doctype html><html lang="en"><head><title>Page ${n}</title><link rel="stylesheet" href="/site.css"><script src="/old.js"></script>${own}</head>` +
        `<body><h1>Page ${n}</h1><img src="/pic.png" alt="p"><p>${`Words of page ${n}. `.repeat(30)}</p>${links}</body></html>`
    );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise((done) => server.close(done)));

const settings = { perHostDelayMs: 0, delayMs: 0, measureCwv: false, keepLinks: true } as const;
async function crawl(options: AuditorOptions = {}) {
  const auditor = new Auditor({ ...settings, ...options });
  const result = await auditor.auditWithCrawl(`${base}/`, PAGES, 3);
  const { files, pages } = auditor.getPageFiles()!;
  return { pages, result, coverage: result.coverage, file: (path: string) => files.find(({ url }) => url === base + path) };
}
const requests = (path: string) => asked.filter((one) => one.endsWith(` ${path}`));

describe('the scripts and stylesheets of a crawl', () => {
  it('are asked for once each, and say their status, size and redirect', async () => {
    const { pages, file } = await crawl();
    expect(requests('/site.css')).toEqual(['GET /site.css']);
    expect(requests('/old.js')).toHaveLength(1);
    expect(file('/site.css')).toMatchObject({ check: 'ok', status: 200, bytes: CSS.length, format: 'css', redirects: 0, redirectsTo: null });
    expect(file('/old.js')).toMatchObject({ check: 'ok', status: 200, bytes: 10, transferBytes: 10, redirects: 1, redirectStatus: 301, redirectsTo: `${base}/new.js` });
    expect(file('/gone.js')).toMatchObject({ check: 'broken', status: 404, bytes: null, reason: 'HTTP 404' });
    // The image checks' own answer, with no request more
    expect(file('/pic.png')).toMatchObject({ check: 'ok', bytes: 900, format: 'png' });
    expect(requests('/pic.png')).toHaveLength(1);
    expect(pages.size).toBe(PAGES);
    expect([...pages.values()].every((list) => list.some(({ url }) => url === `${base}/site.css`))).toBe(true);
  });

  it('are left alone where robots.txt says so, unless the run ignores it', async () => {
    expect((await crawl()).file('/private/x.js')).toMatchObject({ check: 'not-checked', status: null, bytes: null, reason: 'not asked: robots.txt disallows it' });
    expect(requests('/private/x.js')).toEqual([]);
    expect((await crawl({ respectRobots: false })).file('/private/x.js')).toMatchObject({ check: 'ok', status: 200 });
  });

  it('stop at the limits of the image checks, and the coverage says how many were left', async () => {
    const { file, coverage, result } = await crawl({ ruleOptions: { 'images-broken': { max_per_page: 2 } } });
    expect([file('/site.css')!.check, file('/old.js')!.check]).toEqual(['ok', 'ok']);
    expect(file('/gone.js')).toMatchObject({ check: 'not-checked', reason: OUT_OF_BUDGET });
    expect(requests('/gone.js')).toEqual([]);
    expect(coverage).toMatchObject({ filesNotAsked: 1 });
    expect(coverageLine(result as never)).toContain('1 image, script or stylesheet not asked for');
    expect((await crawl()).coverage!.filesNotAsked).toBeUndefined();
  });

  it('are listed but not asked for when no check reads the answers', async () => {
    const { file } = await crawl({ disableRules: [...FILE_RULES] });
    expect(file('/site.css')).toMatchObject({ check: 'not-checked', reason: 'not asked: no check about files was on' });
    expect(requests('/site.css')).toEqual([]);
  });
});

it('a crawl stored while it runs has the files one saved at its end has', async () => {
  const { db, cleanup } = tempDatabase();
  try {
    const writer = AuditWriter.begin(`${base}/`, { db });
    const midway: Array<ReturnType<typeof listAuditFiles>> = [];
    const auditor = new Auditor({
      ...settings,
      recorder: writer,
      onPageComplete: () => {
        writer.flush();
        midway.push(listAuditFiles(db, writer.auditId));
      },
    });
    const result = await auditor.auditWithCrawl(`${base}/`, PAGES, 1);
    // What was stored if the run had been cut short: files, and no word on what came of them
    expect(midway.at(-1)).toMatchObject({ stored: true, complete: false, notice: expect.stringContaining('still running') });
    expect(midway.at(-1)!.rows.every(({ check, status }) => check === 'not-checked' && status === null)).toBe(true);
    writer.complete(result);
    const whole = saveAuditToDatabase(result, { db, pages: auditor.getPageRecords(), links: auditor.getPageLinks(), files: auditor.getPageFiles() });
    const { auditId: _, ...written } = listAuditFiles(db, writer.auditId, { uses: -1 })!;
    const { auditId: __, ...saved } = listAuditFiles(db, whole.auditId, { uses: -1 })!;
    expect(written).toEqual(saved);
    expect(written).toMatchObject({ complete: true, total: 5, rows: { 0: { pages: PAGES } } });
  } finally {
    cleanup();
  }
});

it('a crawl continued after it was cut short has the files of a crawl that never was', async () => {
  const { db, cleanup } = tempDatabase();
  const start = `${base}/`;
  const run = (writer: AuditWriter, journal?: RunJournal, stopAt?: number) => {
    const controller = new AbortController();
    let read = 0;
    const answers = journal && {
      has: (url: string) => journal.has(url),
      render: ((url, load) => journal.render(url, load)) as RunJournal['render'],
      page: (async (url, load) => {
        const answer = await journal.page(url, load);
        if (++read === stopAt) setTimeout(() => controller.abort(), 0);
        return answer;
      }) as RunJournal['page'],
    };
    return new Auditor({ ...settings, recorder: writer, signal: controller.signal, ...(answers && { answers, startedAt: journal.startedAt }) }).auditWithCrawl(start, PAGES, 1);
  };
  const listed = (auditId: string) => listAuditFiles(db, auditId, { uses: -1, sort: 'url' })!.rows;
  try {
    const first = AuditWriter.begin(start, { db });
    const journal = RunJournal.create(db, first.auditId, {})!;
    await expect(run(first, journal, 3)).rejects.toThrow();
    first.interrupt(true);
    journal.close();
    const found = findInterrupted(db, start)!;
    const writer = AuditWriter.resume(found, { db })!;
    // The run writes its pages again, so nothing of the first part stays
    expect(listed(first.auditId)).toEqual([]);
    writer.complete(await run(writer, found.journal));
    found.journal.remove();
    const straight = AuditWriter.begin(start, { db });
    straight.complete(await run(straight));
    expect(listed(first.auditId)).toHaveLength(5);
    expect(listed(first.auditId)).toEqual(listed(straight.auditId));
  } finally {
    cleanup();
  }
});

describe('what a browser loaded', () => {
  const asset = (more: Partial<AssetInfo>): AssetInfo => ({ url: 'https://shop.test/app.js', resourceType: 'script', statusCode: 200, headers: {}, redirectChain: [], redirectLoop: false, ...more });
  const script = { url: 'https://shop.test/app.js', kind: 'script' } as const;
  const answerOf = (row: AssetInfo) => answerOfBrowser(script, resourceRequests([row])[0]!);

  it('is not asked for again', async () => {
    const service = { get: () => Promise.reject(new Error('asked')), getMany: () => Promise.reject(new Error('asked')) };
    const page = { images: [], files: [script], assets: [asset({ decodedBytes: 5000, transferBytes: 1300, headers: { 'content-type': 'text/javascript' } })] };
    const { results } = await checkFiles([page], undefined, { service: service as never, budget: { maxPerPage: 9, maxUrls: 9, budgetMs: 1000 } as never });
    expect(results.get(script.url)).toMatchObject({ check: 'ok', status: 200, bytes: 5000, transferBytes: 1300, redirects: 0 });
  });

  it('is broken for a loop or a 404, and has no size it does not know', () => {
    expect(answerOf(asset({ statusCode: 302, redirectLoop: true }))).toMatchObject({ check: 'broken', reason: 'redirects in a loop' });
    expect(answerOf(asset({ statusCode: 404, decodedBytes: 90 }))).toMatchObject({ check: 'broken', status: 404, bytes: null, transferBytes: null });
    expect(answerOf(asset({ headers: { 'content-encoding': 'br', 'content-length': '700' } }))).toMatchObject({ bytes: null, transferBytes: 700 });
  });
});

it('a stated length is not the size of a file that is sent compressed', () => {
  const info = { url: 'https://shop.test/a.svg', finalUrl: 'https://shop.test/a.svg', status: 200, verdict: 'ok', contentLength: 700, contentType: 'image/svg+xml', headers: { 'content-encoding': 'gzip' } } as unknown as UrlInfo;
  expect(answerOfInfo({ url: info.url, kind: 'image' }, info)).toMatchObject({ bytes: null, transferBytes: 700 });
  expect(answerOfInfo({ url: info.url, kind: 'image' }, { ...info, headers: {} })).toMatchObject({ bytes: 700, transferBytes: 700 });
});

it('a format is what the server says of a file that loads, else its ending', () => {
  const of = (url: string, contentType: string | null, check: 'ok' | 'broken' = 'ok') => formatOf({ url: `https://shop.test/${url}`, contentType, check });
  expect([of('a.jpg', 'image/webp'), of('image?id=1', 'image/jpeg'), of('a.JPG', null), of('a.png', 'text/html', 'broken'), of('x.mjs', 'application/octet-stream'), of('load', 'text/plain')]).toEqual(['webp', 'jpeg', 'jpeg', 'png', 'js', null]);
});

it('files past the rows a render keeps of a page are counted, on every page', () => {
  const records = new FileRecords();
  const page = (path: string, droppedFiles?: number) =>
    ({ url: `https://shop.test${path}`, finalUrl: `https://shop.test${path}`, images: [], files: [], resourceLedger: { rows: 500, droppedRows: 200, ...(droppedFiles && { droppedFiles }) } }) as unknown as AuditContext;
  for (const context of [page('/', 120), page('/a', 4), page('/b')]) records.take(context);
  expect(records.settle(undefined)).toMatchObject({ files: [], leftOut: 0, uncounted: 124 });
});
