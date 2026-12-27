/**
 * URLs that answer 4xx or 5xx, against a real server: a site whose start page
 * is one is refused on every surface and never stored as a score, and one
 * further in is judged by its answer alone, in the audit and in a comparison.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Auditor } from '../audit/auditor.js';
import { AuditError } from '../shared/errors.js';
import { ERROR_PAGE_RULES } from './error-pages.js';
import { getRuleById } from '../rules/registry.js';
import { AuditSession } from '../dashboard/audit-session.js';
import { compareChanges, comparePage } from '../dashboard/comparison.js';
import { AuditWriter } from '../storage/audit-writer.js';
import { closeAuditsDatabase, getAuditsDatabase } from '../storage/audits-db/index.js';
import { findInterrupted } from '../storage/run-journal.js';
import { crawlSite } from '../commands/crawl.js';
import { getDefaultConfig } from '../config/defaults.js';
import { ruleTallies } from '../scoring/rule-tally.js';
import { allResults } from '../testing/test-results.js';

type Answer = { status: number; body?: string; headers?: Record<string, string> };

const ERROR_BODY = '<!doctype html><html><body><p>Sorry.</p><a href="/ok">Home</a></body></html>';
const page = (title: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><main><h1>${title}</h1>` +
  '<a href="/ok">Ok</a> <a href="/broken">Broken</a> <a href="/denied">Denied</a> <a href="/moved">Moved</a></main></body></html>';

let server: http.Server;
let base: string;
let answers: Record<string, Answer> = {};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const { status, body = '', headers } = answers[req.url ?? '/'] ?? { status: 404, body: ERROR_BODY };
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers }).end(body);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => {
  closeAuditsDatabase();
  server.close();
});
afterEach(() => void (answers = {}));

const auditor = (options = {}) => new Auditor({ externalLinks: { enabled: false }, ...options });
const codeOf = (run: Promise<unknown>) => run.then(() => 'scored', (error: unknown) => (error instanceof AuditError ? `${error.code}: ${error.message}` : String(error)));

describe('a crawl whose start page is not a page', () => {
  const refused: Array<[string, Record<string, Answer>, RegExp]> = [
    ['answers 500', { '/': { status: 500, body: ERROR_BODY } }, /^http-error: The page returned HTTP 500\.$/],
    ['answers 404', { '/': { status: 404, body: ERROR_BODY } }, /^http-error: The page returned HTTP 404\.$/],
    ['answers 500 with nothing', { '/': { status: 500 } }, /^http-error: The page returned HTTP 500\.$/],
    [
      'redirects to a 404',
      { '/': { status: 301, headers: { location: '/gone' } }, '/gone': { status: 404, body: ERROR_BODY } },
      /^http-error: The page returned HTTP 404 \(redirected to http:\/\/127\.0\.0\.1:\d+\/gone\)\.$/,
    ],
    ['answers 200 with nothing', { '/': { status: 200 } }, /^non-html: .*empty response body/],
    ['answers with JSON', { '/': { status: 200, body: '{}', headers: { 'content-type': 'application/json' } } }, /^non-html: .*application\/json/],
  ];

  it.each(refused)('that %s ends as a single-page audit of it does', async (_name, given, expected) => {
    answers = given;
    const single = await codeOf(auditor().audit(base));
    expect(single).toMatch(expected);
    expect(await codeOf(auditor().auditWithCrawl(base, 5, 2))).toBe(single);
    // `seomator crawl` stores pages for `analyze` to score: the same answer
    expect(await codeOf(crawlSite(base, getDefaultConfig(), 5))).toBe(single);
  });

  it.each([404, 500])('fails a stored run on %i, leaving no audit and nothing to resume', async (status) => {
    answers = { '/': { status, body: ERROR_BODY } };
    const session = new AuditSession({ source: 'dashboard', auditorOptions: { externalLinks: { enabled: false } } });
    await expect(session.start({ url: base, crawl: true, maxPages: 5, concurrency: 1 })).rejects.toThrow(`HTTP ${status}`);
    expect(session.getState()).toMatchObject({ status: 'error', auditId: null, error: { code: 'http-error', message: `The page returned HTTP ${status}.` } });
    expect(session.getState()).not.toHaveProperty('resumable');
    const db = getAuditsDatabase();
    expect(db.getDb().prepare('SELECT COUNT(*) FROM audits').pluck().get()).toBe(0);
    expect(findInterrupted(db, base)).toBeNull();
  });
});

describe('an error further into a crawl', () => {
  const broken = (): Record<string, Answer> => ({
    '/': { status: 200, body: page('Start page of the shop') },
    '/ok': { status: 200, body: page('A page of the shop') },
    '/broken': { status: 500, body: ERROR_BODY },
    '/denied': { status: 403, body: ERROR_BODY },
    '/moved': { status: 302, headers: { location: '/nowhere' } },
  });

  it('is judged by its answer, not as a page of content', async () => {
    answers = broken();
    const result = await auditor().auditWithCrawl(base, 10, 2);
    const errors = ['broken', 'denied', 'moved'].map((path) => base + path);
    expect([...result.coverage!.errorPages!].sort()).toEqual(errors);
    expect(result.coverage!.errorResponses).toBe(3);

    const rows = result.categoryResults.flatMap((category) => category.results);
    const said = (path: string) => rows.filter((row) => row.details?.['pageUrl'] === base + path).map((row) => `${row.ruleId} ${row.status}`).sort();
    expect(said('broken')).toEqual(['technical-server-error fail']);
    expect(said('denied')).toEqual(['technical-4xx-non-404 fail']);
    expect(said('moved')).toEqual(['redirect-broken fail', 'redirect-type warn']);
    // The links to them are the linking pages' finding
    expect(said('ok')).toContain('links-broken-internal fail');

    // A rule that did not run on them does not count them as passed either
    const titles = result.categoryResults.flatMap(ruleTallies).find((rule) => rule.ruleId === 'core-title-present')!;
    expect(titles).toMatchObject({ passed: 2, failed: 0 });
    expect(allResults(result).filter((row) => row.ruleId === 'core-title-present').map((row) => row.details?.['pageUrl'])).toEqual([base, `${base}ok`]);
  });

  it('is run by rules that exist', () => {
    for (const id of ERROR_PAGE_RULES) expect(getRuleById(id), id).toBeDefined();
  });

  it('counts its status as fixed once it works, and nothing about its content', async () => {
    const crawl = async () => {
      const run = { crawl: true, maxPages: 10, concurrency: 2, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 30_000 };
      const writer = AuditWriter.begin(base, { db: getAuditsDatabase(), run });
      const recorded = auditor({ recorder: writer });
      return writer.complete(await recorded.auditWithCrawl(base, 10, 2), { site: recorded.getSiteFiles() }).auditId;
    };
    answers = broken();
    const before = await crawl();
    // An audit of 8.1.0 ran every rule on the error page
    const db = getAuditsDatabase().getDb();
    const id = db.prepare('SELECT id FROM audits WHERE audit_id = ?').pluck().get(before);
    const at = db.prepare('SELECT id, position FROM audit_pages WHERE audit_id = ? AND url = ?').get(id, `${base}broken`) as { id: number; position: number };
    const rule = db.prepare("SELECT id FROM audit_rules WHERE audit_id = ? AND rule_id = 'core-title-present'").pluck().get(id);
    db.prepare("INSERT INTO audit_findings (rule_ref, page_id, position, status, score, message) VALUES (?, ?, ?, 'fail', 0, 'No title')").run(rule, at.id, at.position);
    db.prepare("UPDATE audit_rules SET fail_pages = 1, pass_pages = pass_pages + 2 WHERE id = ?").run(rule);

    answers = { ...broken(), '/broken': { status: 200, body: page('A page that works again') } };
    const after = await crawl();
    const view = comparePage(getAuditsDatabase(), after, before, `${base}broken`)!;
    const changes = Object.fromEntries(view.issues.map((issue) => [issue.ruleId, issue.change]));
    expect(changes).toMatchObject({ 'technical-server-error': 'resolved', 'core-title-present': 'was-error' });
    expect(view.issues.filter((issue) => issue.change === 'resolved')).toHaveLength(1);
    expect(compareChanges(getAuditsDatabase(), after, before)!.issues.find((issue) => issue.ruleId === 'core-title-present')).toMatchObject({
      before: 1, after: 0, resolved: 0, onErrorPages: 1,
    });
    // And the other way round: the page breaks, and only its status is new
    const back = comparePage(getAuditsDatabase(), before, after, `${base}broken`)!.issues.filter((issue) => issue.ruleId.startsWith('content-') || issue.ruleId.startsWith('core-'));
    expect(back.filter((issue) => issue.change === 'resolved' || issue.change === 'appeared')).toEqual([]);
  });
});
