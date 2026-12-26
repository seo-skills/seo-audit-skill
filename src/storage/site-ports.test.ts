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
import { Auditor } from '../auditor.js';
import { runCompare, type CompareOptions } from '../commands/compare.js';
import { getSiteRuleHistory } from '../dashboard/site-views.js';
import { listDomains } from '../dashboard/queries.js';
import { closeAuditsDatabase, getAuditsDatabase } from './index.js';
import { makeAuditResult, simpleSpec } from './audits-db/test-fixtures.js';
import { AuditsDatabase } from './audits-db/index.js';
import { htmlSeries } from './html-recorder.js';
import { saveAuditToDatabase } from './save-audit.js';
import { domainOf, findSite } from './site.js';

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
async function compare(target: string | undefined, options: Partial<CompareOptions> = {}) {
  const out: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((text) => void out.push(String(text)));
  vi.spyOn(console, 'error').mockImplementation((text) => void out.push(String(text)));
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => (out.push(String(text)), true));
  await runCompare(target, { json: true, trend: false, failOnRegression: false, ...options });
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
