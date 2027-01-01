/**
 * The same site audited twice with one link cache: the second run reads the
 * answers of the first and must come to the same results. A cache that kept
 * the status alone made every redirecting link look fixed, and `compare`
 * called those pages resolved.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { Auditor, type AuditorOptions } from '../audit/auditor.js';
import { UrlService } from '../net/url-service.js';
import { pdfSizeRule } from '../rules/crawl/pdf-size.js';
import { brokenInternalRule } from '../rules/links/broken-internal.js';
import { redirectChainsRule } from '../rules/links/redirect-chains.js';
import { createTestContext } from '../testing/test-context.js';
import { AuditWriter } from '../storage/audit-writer.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { tempDatabase } from '../storage/audits-db/test-fixtures.js';
import { LinkCache } from '../storage/link-cache.js';
import { allResults } from '../testing/test-results.js';
import type { AuditResult, ExternalLinksExtras, LinkInfo } from '../types.js';

const RULE = 'links-external-redirect';
/** Every category with a rule that reads a status check */
const CATEGORIES = ['links', 'redirect', 'crawl', 'images', 'technical'];
/** External links of each page; `/refused` answers 403, which no cache keeps, so some link is always asked */
const LINKS: Record<string, string[]> = {
  '/': ['/ok'],
  '/a': ['/moved', '/refused'],
  '/b': ['/twice', '/refused'],
  '/c': ['/moved-gone', '/refused'],
  '/d': ['/ok', '/refused'],
  '/e': ['/gone'],
};
const REDIRECTING = ['/a', '/b'];

let site: http.Server;
let other: http.Server;
let at: string;
let away: string;
let redirects: Record<string, string>;
let silent: Set<string>;
let asked: string[];

const listen = (server: http.Server) => new Promise<number>((done) => server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port)));

beforeAll(async () => {
  other = http.createServer((req, res) => {
    const path = req.url!;
    asked.push(`${req.method} ${path}`);
    if (silent.has(path)) return void req.socket.destroy();
    if (redirects[path]) return void res.writeHead(301, { location: redirects[path] }).end();
    const image = path === '/hero.jpg';
    res.writeHead(path === '/gone' ? 404 : path === '/refused' ? 403 : 200, { 'content-type': image ? 'image/jpeg' : 'text/html', 'content-length': image ? 400_000 : 2 });
    // An image is only ever asked with HEAD here
    res.end(req.method === 'HEAD' ? undefined : 'ok');
  });
  // Another host name for the same machine, so its links are external
  away = `http://localhost:${await listen(other)}`;
  site = http.createServer((req, res) => {
    const links = LINKS[req.url!];
    if (!links) return void res.writeHead(404).end();
    const own = Object.keys(LINKS).map((path) => `<a href="${path}">Page ${path}</a>`);
    const partners = links.map((path) => `<a href="${away}${path}">Partner ${path}</a>`);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="en"><title>Page ${req.url}</title><h1>${req.url}</h1><img src="${away}/hero.jpg" alt="Hero">${own.join(' ')}${partners.join(' ')}</html>`);
  });
  at = `http://127.0.0.1:${await listen(site)}`;
});
afterAll(() => {
  for (const server of [site, other]) server?.close();
});

let dir: string;
let db: AuditsDatabase;
let cleanup: () => void;
let cache: LinkCache;
const cacheFile = () => join(dir, 'link-cache.db');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'seomator-warm-'));
  ({ db, cleanup } = tempDatabase());
  cache = new LinkCache({ dbPath: cacheFile() });
  redirects = { '/moved': '/new', '/twice': '/moved', '/moved-gone': '/gone' };
  silent = new Set();
  asked = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
  cache.close();
  cleanup();
  rmSync(dir, { recursive: true, force: true });
});

interface Run {
  result: AuditResult;
  id: number;
  /** Requests the other host got */
  asked: string[];
}

async function crawl(externalLinks: AuditorOptions['externalLinks'] = { cache }): Promise<Run> {
  asked = [];
  const writer = AuditWriter.begin(`${at}/`, { db });
  const auditor = new Auditor({ categories: CATEGORIES, perHostDelayMs: 0, delayMs: 0, measureCwv: false, includePassed: true, recorder: writer, externalLinks });
  const result = await auditor.auditWithCrawl(`${at}/`, 20, 1);
  const { auditId } = writer.complete(result);
  return { result, id: db.getAudit(auditId)!.id, asked: asked.sort() };
}

/** Every rule's verdict, message and details on every page, but for how long a page took and the random name of the 404 probe */
const verdicts = ({ result }: Run) =>
  allResults(result)
    .filter(({ ruleId }) => ruleId !== 'technical-timeout')
    .map(({ ruleId, status, message, details }) => JSON.stringify({ ruleId, status, message, details }).replace(/nonexistent-page-\w+/, 'nonexistent-page'))
    .sort();
const redirectPages = ({ result }: Run, status: string) =>
  allResults(result)
    .filter((r) => r.ruleId === RULE && r.status === status)
    .map((r) => new URL(String(r.details?.['pageUrl'])).pathname)
    .sort();
const storedTargets = ({ id }: Run) =>
  db.getDb().prepare('SELECT url, verdict, status, redirects_to AS redirectsTo FROM audit_link_targets WHERE audit_id = ? ORDER BY url').all(id);
const issuesOf = (before: Run, after: Run) => db.crawlDiff(after.id, before.id).issues();

describe('a second crawl with the answers of the first', () => {
  it('gives every rule the same result, stores the same link targets, and changes nothing in compare', async () => {
    const cold = await crawl();
    const warm = await crawl();

    expect(redirectPages(cold, 'warn')).toEqual(REDIRECTING);
    // Its link ends at a 404: links-external-valid has it
    expect(redirectPages(cold, 'not-measured')).toContain('/c');
    expect(verdicts(warm)).toEqual(verdicts(cold));
    expect(storedTargets(warm)).toEqual(storedTargets(cold));
    expect(storedTargets(warm)).toContainEqual({ url: `${away}/moved`, verdict: 'ok', status: 200, redirectsTo: `${away}/new` });
    expect(issuesOf(cold, warm).filter(({ before, after, stayed }) => before !== stayed || after !== stayed)).toEqual([]);

    // Settled answers came from the cache: only the refusal, and the size of the image, were asked
    expect((warm.result.extras?.externalLinks as ExternalLinksExtras).fromCache).toBe(5);
    expect(warm.asked).toEqual(['GET /refused', 'HEAD /hero.jpg', 'HEAD /refused']);
  }, 30_000);

  it('gives the same results as one that ignores the cache', async () => {
    await crawl();
    const warm = await crawl();
    const fresh = await crawl({ cache, refresh: true });
    expect(verdicts(fresh)).toEqual(verdicts(warm));
  }, 30_000);

  it('asks the links of an old cache again, once, instead of passing them', async () => {
    const cold = await crawl();
    cache.close();
    const file = new Database(cacheFile());
    file.exec('ALTER TABLE link_cache DROP COLUMN final_url');
    file.close();
    cache = new LinkCache({ dbPath: cacheFile() });

    const upgraded = await crawl();
    expect(verdicts(upgraded)).toEqual(verdicts(cold));
    expect(upgraded.asked).toEqual(cold.asked);
    const warm = await crawl();
    expect(verdicts(warm)).toEqual(verdicts(cold));
    expect(warm.asked).toHaveLength(3);
  }, 30_000);
});

describe('a link that stops redirecting', () => {
  it('is resolved once its answer says so, not while the cached one says it redirects', async () => {
    const before = await crawl();
    delete redirects['/moved'];
    const cached = await crawl();
    expect(redirectPages(cached, 'warn')).toEqual(REDIRECTING);

    const fresh = await crawl({ cache, refresh: true });
    // `/twice` still leads to `/moved`
    expect(redirectPages(fresh, 'warn')).toEqual(['/b']);
    expect(issuesOf(before, fresh).find(({ ruleId }) => ruleId === RULE)).toMatchObject({ before: 2, after: 1, resolved: 1, stayed: 1 });
    // And the next run reads that from the cache
    expect(redirectPages(await crawl(), 'warn')).toEqual(['/b']);
  }, 40_000);

  it('is not resolved when it gave no answer this time', async () => {
    const before = await crawl({ cache: undefined });
    silent.add('/moved');
    const after = await crawl({ cache: undefined });
    expect(redirectPages(after, 'not-measured')).toEqual(['/a', '/b', '/c']);
    expect(issuesOf(before, after).find(({ ruleId }) => ruleId === RULE)).toMatchObject({ before: 2, after: 0, resolved: 0, notMeasuredNow: 2 });
  }, 40_000);
});

describe('own pages read through the link cache', () => {
  const link = (href: string) => ({ href, text: 'x', isInternal: true, isNoFollow: false }) as LinkInfo;

  it('does not keep answers of the site under its www. name or bare name', async () => {
    let status = 200;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status })));
    const run = () => {
      const urls = new UrlService({ siteUrl: 'https://example.com/', cache });
      return brokenInternalRule.run(createTestContext('<html></html>', { url: 'https://www.example.com/', links: [link('https://www.example.com/p')], urls }));
    };
    expect((await run()).status).toBe('pass');
    status = 404;
    expect((await run()).status).toBe('fail');
    status = 200;
    expect((await run()).status).toBe('pass');
  });

  it('keeps the redirects and the PDF sizes of a site that answers from another domain', async () => {
    const page = 'https://moved-site.test/';
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const response = new Response(null, { status: 200, headers: url.endsWith('.pdf') ? { 'content-length': String(20 * 1024 * 1024) } : {} });
      Object.defineProperty(response, 'url', { value: url.endsWith('/old') ? `${page}new` : url });
      return response;
    }));
    // The first 20 links are followed hop by hop; the last one is read from its status check
    const links = [...Array.from({ length: 20 }, (_, i) => link(`${page}p${i}`)), link(`${page}old`)];
    const run = async () => {
      const context = createTestContext(`<html><body><a href="${page}big.pdf">PDF</a></body></html>`, {
        url: page, links, urls: new UrlService({ siteUrl: 'https://start.test/', cache }),
      });
      return [await redirectChainsRule.run(context), await pdfSizeRule.run(context)];
    };
    const cold = await run();
    expect(cold.map(({ status }) => status)).toEqual(['warn', 'warn']);
    expect(cache.get(`${page}old`)).toMatchObject({ finalUrl: `${page}new` });
    expect(await run()).toEqual(cold);
  });
});
