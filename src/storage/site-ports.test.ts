/**
 * Two sites on one machine, told apart by their port: neither compares,
 * counts, prunes or crawls the other's pages.
 */
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../rules/loader.js';
import { Auditor } from '../audit/auditor.js';
import { runCompare, type CompareOptions } from '../commands/compare.js';
import { runLinks, type LinksOptions } from '../commands/links.js';
import { getSiteRuleHistory } from '../dashboard/site-views.js';
import { listDomains } from '../dashboard/queries.js';
import { closeAuditsDatabase, getAuditsDatabase } from './index.js';
import { makeAuditResult, saveLinkedAudit, simpleSpec } from './audits-db/test-fixtures.js';
import { AuditsDatabase } from './audits-db/index.js';
import { htmlSeries } from './html-recorder.js';
import { saveAuditToDatabase } from './save-audit.js';
import { domainOf } from './domain.js';
import { findSite, likelyUrl } from './site.js';

const A = 'http://localhost:3000/';
const B = 'http://localhost:4000/';

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'seomator-ports-'));
  process.env['SEOMATOR_HOME'] = home;
});
afterEach(() => {
  closeAuditsDatabase();
  delete process.env['SEOMATOR_HOME'];
  rmSync(home, { recursive: true, force: true });
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

const save = (url: string, score = 80) => saveAuditToDatabase(makeAuditResult(url, simpleSpec(url), score), { db: getAuditsDatabase() } as never);

/** What `seomator compare` prints as JSON, and its exit code */
const compare = (target: string | undefined, options: Partial<CompareOptions> = {}) =>
  printed(() => runCompare(target, { json: true, trend: false, failOnRegression: false, ...options }));

/** The same of `seomator links`, parsed */
async function links(target: string, options: Partial<LinksOptions> = {}) {
  const { code, text } = await printed(() => runLinks(target, { format: 'json', ...options }));
  return { code, answer: JSON.parse(text) };
}

async function printed(run: () => Promise<void>) {
  const out: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((text) => void out.push(String(text)));
  vi.spyOn(console, 'error').mockImplementation((text) => void out.push(String(text)));
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => (out.push(String(text)), true));
  await run();
  vi.restoreAllMocks();
  const code = process.exitCode;
  process.exitCode = undefined;
  return { code, text: out.join('\n') };
}

describe('the site of an audit', () => {
  it('is its host with a port of its own, and without a default one', () => {
    expect([A, 'https://example.com:443/a', 'http://example.com:80/', 'https://example.com:8443/', 'http://[::1]:3000/'].map(domainOf)).toEqual([
      'localhost:3000',
      'example.com',
      'example.com',
      'example.com:8443',
      '[::1]:3000',
    ]);
  });

  it('keeps the history, the overview and the previous audit of each port apart', () => {
    save(A, 20);
    const first = save(B, 80);
    expect(first.previousAuditId).toBeNull();
    const second = save(B, 83);
    expect(second.previousAuditId).toBe(first.auditId);
    const db = getAuditsDatabase();
    expect(db.getScoreTrend('localhost:4000').map((point) => point.score)).toEqual([80, 83]);
    expect(getSiteRuleHistory(db, 'localhost:4000')!.audits).toHaveLength(2);
    expect(listDomains(db).map((row) => row.domain).sort()).toEqual(['localhost:3000', 'localhost:4000']);
    expect(htmlSeries(A, true)).not.toBe(htmlSeries(B, true));
  });

  it('is found by its bare host while only one port is stored', () => {
    save(A);
    const db = getAuditsDatabase();
    expect(findSite(db, 'localhost')).toEqual({ domain: 'localhost:3000', ports: [] });
    save(B);
    expect(findSite(db, 'localhost')).toEqual({ domain: 'localhost', ports: ['localhost:3000', 'localhost:4000'] });
    save('https://example.com/');
    expect(findSite(db, 'example.com:80').domain).toBe('example.com');
  });
});

describe('an audit stored before 9.0, filed under its hostname', () => {
  it('is filed under its port when the database is opened, its comparisons too', () => {
    const file = join(home, 'old.db');
    let db = AuditsDatabase.open(file);
    const one = saveAuditToDatabase(makeAuditResult(A, simpleSpec(A)), { db } as never);
    saveAuditToDatabase(makeAuditResult(A, simpleSpec(A)), { db } as never);
    const plain = saveAuditToDatabase(makeAuditResult('https://example.com/', simpleSpec('https://example.com/')), { db } as never);
    db.getDb().exec("UPDATE audits SET domain = 'localhost' WHERE domain LIKE 'localhost%'; UPDATE audit_comparisons SET domain = 'localhost'");
    db.close();

    db = AuditsDatabase.open(file);
    expect(db.getAudit(one.auditId)!.domain).toBe('localhost:3000');
    expect(db.getAudit(plain.auditId)!.domain).toBe('example.com');
    expect(db.getComparisonsByDomain('localhost:3000')).toHaveLength(1);
    db.close();
  });
});

describe('seomator compare', () => {
  it('compares no other port, and says which are stored', async () => {
    save(A);
    save(B);
    const alone = await compare('localhost:4000');
    expect(alone.code).toBe(2);
    expect(alone.text).toContain('Only one stored audit for localhost:4000');
    // The site is served over http, and its audit knows
    expect(JSON.parse(alone.text).hint).toBe(`Run another: seomator audit ${B}`);
    const bare = await compare('localhost');
    expect(bare.code).toBe(2);
    expect(bare.text).toContain('localhost:3000, localhost:4000');
  });

  it('refuses a check neither audit ran, with the names close to it', async () => {
    save(A);
    save(A);
    const db = getAuditsDatabase();
    const known = getSiteRuleHistory(db, 'localhost:3000')!.rules[0]!.ruleId;
    const wrong = await compare('localhost:3000', { rule: `${known}x` });
    expect(wrong.code).toBe(2);
    expect(JSON.parse(wrong.text)).toMatchObject({ code: 'invalid-option', message: expect.stringContaining(`Did you mean "${known}"`) });
    expect((await compare('localhost:3000', { rule: known })).code ?? 0).toBe(0);
  });
});

describe('the command suggested for a site with no audits', () => {
  it('has the scheme it was typed with, else http for a machine of one\'s own and https for the rest', async () => {
    const hint = async (target: string) => JSON.parse((await compare(target)).text).hint;
    expect(await hint('http://shop.example/')).toBe('Run: seomator audit http://shop.example/');
    expect(await hint('localhost:3000')).toBe('Run: seomator audit http://localhost:3000');
    expect(await hint('shop.example')).toBe('Run: seomator audit https://shop.example');
    expect(['127.0.0.1:80', '[::1]:3000', 'app.localhost', 'localhost.example', '1.example:8080'].map((name) => likelyUrl(name).split(':')[0])).toEqual(['http', 'http', 'http', 'https', 'https']);
  });
});

describe('seomator links', () => {
  it('finds a page typed without its scheme, or with the other one', async () => {
    saveLinkedAudit(getAuditsDatabase(), A);
    for (const typed of ['localhost:3000/a', 'http://localhost:3000/a', 'https://localhost:3000/a', 'localhost/a', 'http://localhost/a']) {
      const { answer } = await links(typed);
      expect([typed, answer.url, answer.counts?.links]).toEqual([typed, `${A}a`, 1]);
    }
    expect((await links('localhost:3000/a', { out: true })).answer.counts.links).toBe(1);
    expect((await links('localhost/gone', { audit: 'localhost:3000' })).answer).toMatchObject({ url: `${A}gone`, crawled: false });
    // On an https site too
    saveLinkedAudit(getAuditsDatabase(), 'https://shop.example/');
    expect((await links('shop.example/a')).answer.url).toBe('https://shop.example/a');
    expect((await links('http://shop.example/a')).answer.url).toBe('https://shop.example/a');
  });

  it('takes an address without its scheme for the page of the site, when a link names the other one too', async () => {
    const pages: string[] = [];
    for (const [own, other] of [['http', 'https'], ['https', 'http']] as const) {
      const site = `${own}://${own}.example/`;
      const { auditId } = saveAuditToDatabase(makeAuditResult(site, simpleSpec(site)), {
        db: getAuditsDatabase(),
        links: {
          pages: new Map(),
          targets: [other, own].map((scheme) => ({ url: `${scheme}://${own}.example/a`, internal: true, page: null, check: 'ok' as const, status: 200, redirectsTo: null, reason: null })),
        },
      });
      expect(auditId).toBeTruthy();
      pages.push((await links(`${own}.example/a`)).answer.url);
    }
    expect(pages).toEqual(['http://http.example/a', 'https://https.example/a']);
  });

  it('names the ports that are stored when the one typed is not', async () => {
    saveLinkedAudit(getAuditsDatabase(), A);
    const stored = { code: 2, answer: { code: 'audit-not-found', hint: 'Stored on this host: localhost:3000. Name one with its port.' } };
    expect(await links('http://localhost:9999/a')).toMatchObject(stored);
    expect(await links('localhost:9999/a', { out: true })).toMatchObject(stored);
    expect(await links('localhost:9999', { broken: true })).toMatchObject(stored);
    saveLinkedAudit(getAuditsDatabase(), B);
    expect((await links('localhost/a')).answer.hint).toContain('localhost:3000, localhost:4000');
    // The site is stored and the page is not: its port was right
    expect((await links('localhost:3000/nowhere')).answer).toMatchObject({ code: 'page-not-found', hint: expect.not.stringContaining('Stored on this host') });
  });
});

describe('a crawl', () => {
  const servers: http.Server[] = [];
  afterAll(() => Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve)))));

  it('keeps to its own port and calls the other one external', async () => {
    const start = async (html: () => string) => {
      const asked: string[] = [];
      const server = http.createServer((req, res) => {
        asked.push(req.url!);
        res.writeHead(200, { 'content-type': 'text/html' }).end(req.url === '/robots.txt' ? '' : html());
      });
      servers.push(server);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      return { asked, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` };
    };
    const other = await start(() => '<html><body>other</body></html>');
    const site = await start(() => `<html><body><a href="/own">own page</a><a href="${other.base}foreign">other site</a></body></html>`);
    const result = await new Auditor({ perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false } }).auditWithCrawl(site.base, 10, 2);
    expect(result.crawledPages).toBe(2);
    expect(other.asked).toEqual([]);
  });
});
