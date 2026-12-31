/**
 * A linked URL that answers with a file (JSON, a feed, plain text, an image)
 * is listed with its status, type and size, and judged as no page. HTML sent
 * under a wrong header is still a page, and its header still a finding.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileSize, isHtmlAnswer } from './html-answer.js';
import { Auditor } from '../audit/auditor.js';
import { coverageLine } from '../reporters/coverage-line.js';
import { AuditWriter } from '../storage/audit-writer.js';
import { getAuditDetail } from '../dashboard/queries.js';
import { getAuditsDatabase } from '../storage/index.js';
import { crawlSite, crawlWarnings } from '../commands/crawl.js';
import { getDefaultConfig } from '../config/index.js';
import '../rules/loader.js';

const DOC = '<!doctype html><html lang="en"><head><title>T</title></head><body><h1>T</h1></body></html>';

describe('isHtmlAnswer', () => {
  it.each([
    ['text/html', ''],
    ['text/html; charset=utf-8', '{{ header }}<h1>Hello</h1>'],
    ['text/html', '[gallery] of the year'],
    ['text/html', '<p>part</p>'],
    ['application/xhtml+xml', '<x/>'],
    ['TEXT/HTML', 'words'],
    ['text/plain', DOC],
    ['application/json', DOC],
    ['application/pdf', DOC],
    ['text/plain', `\uFEFF\r\n  ${DOC}`],
    ['text/plain', `<!-- built <html> -->\n<!-- two -->${DOC}`],
    ['application/xml', `<?xml version="1.0"?>\n<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "x"><html xmlns="http://www.w3.org/1999/xhtml"/>`],
    ['text/xml', '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"></html>'],
    ['text/plain', '<HTML><BODY>x</BODY></HTML>'],
    ['text/plain', '<div class="a"><h1>Hello</h1></div>'],
    ['application/octet-stream', '<title>x</title><p>y</p>'],
    [null, DOC],
    [null, '<h1>Hello</h1>'],
    [null, 'Notice: undefined index\n<html><body>x</body></html>'],
    [undefined, ''],
  ])('%s %j is a page', (type, body) => expect(isHtmlAnswer(type, body)).toBe(true));

  it.each([
    ['text/html; charset=utf-8', '{"status":"ok","html":"<body></body>"}'],
    ['text/html', '\uFEFF\n[1, 2]'],
    ['application/json', '{}'],
    ['application/json', ''],
    ['application/json', '{"html":"<!doctype html><html></html>"}'],
    ['application/ld+json', '[]'],
    ['text/plain', 'User-agent: *'],
    ['text/plain', ''],
    ['text/plain', 'Write <!doctype html> first, then <html>.'],
    ['text/plain', '<your name> goes here'],
    ['text/csv', 'a,b\n1,2'],
    ['application/rss+xml', '<?xml version="1.0"?><rss version="2.0"><channel><title>T</title></channel></rss>'],
    ['text/xml', '<!-- feed --><feed xmlns="http://www.w3.org/2005/Atom"><title>T</title></feed>'],
    ['application/xml', '<p>an XML vocabulary of its own</p>'],
    ['image/svg+xml', '<!DOCTYPE svg PUBLIC "x" "y"><svg/>'],
    ['image/png', '\uFFFDPNG'],
    ['application/javascript', 'document.write("<html>")'],
    [null, '{"a":"<body>"}'],
    [null, '<?xml version="1.0"?><rss><description><![CDATA[<body>]]></description></rss>'],
    [null, 'plain words'],
  ])('%s %j is a file', (type, body) => expect(isHtmlAnswer(type, body)).toBe(false));

  it('does not take long over a body that is all openings', () => {
    const started = Date.now();
    isHtmlAnswer('text/plain', '<!--'.repeat(500_000));
    isHtmlAnswer(null, '<? <!-- '.repeat(500_000));
    isHtmlAnswer(null, ' '.repeat(2_000_000));
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe('fileSize', () => {
  it('is what the server stated, else what was read, else unknown', () => {
    expect(fileSize({ 'content-length': '900' }, '{}')).toBe(900);
    expect(fileSize({ 'content-length': '900', 'content-encoding': 'gzip' }, '{"é":1}')).toBe(8);
    expect(fileSize({}, '{}')).toBe(2);
    expect(fileSize({}, '\uFFFDPNG')).toBeNull();
  });
});

const FILES: Record<string, [string | undefined, string]> = {
  '/json': ['application/json', '{}'],
  '/feed': ['application/rss+xml', '<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><description><![CDATA[<a href="/from-feed">x</a>]]></description></channel></rss>'],
  '/notes': ['text/plain; charset=utf-8', 'plain words'],
  '/notes.txt': ['text/plain', 'plain words'],
  '/table.csv': ['text/csv', 'a,b'],
  '/no-type': [undefined, '{"a":1}'],
};
const PAGES: Record<string, [string | undefined, string]> = {
  '/html-as-text': ['text/plain', DOC],
  '/html-as-json': ['application/json', DOC],
  '/html-no-type': [undefined, DOC],
  '/empty': ['text/html', ''],
};

let server: http.Server;
let base: string;
let home: string;
const asked: string[] = [];

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-files-'));
  process.env['SEOMATOR_HOME'] = home;
  server = http.createServer((req, res) => {
    const path = req.url!;
    asked.push(path);
    const known = FILES[path] ?? PAGES[path];
    if (known) {
      const [type, body] = known;
      return void res.writeHead(200, type ? { 'content-type': type } : {}).end(body);
    }
    if (path === '/moved') return void res.writeHead(302, { location: '/json' }).end();
    if (path === '/json-404') return void res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":1}');
    if (path !== '/') return void res.writeHead(404).end();
    const links = [...Object.keys(FILES), ...Object.keys(PAGES), '/json-404', '/moved', '/photo.png'].map((to) => `<a href="${to}">to ${to}</a>`).join(' ');
    res.writeHead(200, { 'content-type': 'text/html' }).end(DOC.replace('</body>', `${links}</body>`));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  rmSync(home, { recursive: true, force: true });
});

describe('a crawl that links to files', () => {
  it('lists them and judges none, while HTML under a wrong header is judged for it', async () => {
    const writer = AuditWriter.begin(`${base}/`, { projectName: 'files', source: 'cli' } as never);
    const auditor = new Auditor({ measureCwv: false, externalLinks: { enabled: false }, recorder: writer });
    const result = await auditor.auditWithCrawl(`${base}/`, 30, 1);
    const files = [...Object.keys(FILES), '/moved'];
    const judged = ['/', ...Object.keys(PAGES), '/json-404'];

    // Counts: a file is no page, and no gap
    expect(result.crawledPages).toBe(judged.length);
    expect(result.completionState).toBe('completed');
    expect([...result.coverage!.pages!].sort()).toEqual(judged.map((path) => `${base}${path}`).sort());
    expect(result.coverage).toMatchObject({ attempted: judged.length, measured: judged.length, notHtml: files.length });
    expect(result.coverage!.notHtmlSample).toContainEqual({ url: `${base}/json`, contentType: 'application/json', sizeBytes: 2 });
    expect(coverageLine(result)).toContain(`Files: ${files.length} linked URLs are not HTML pages, listed and not scored (${base}/json application/json`);

    // No finding names a file; the wrong headers are still findings
    const named = result.categoryResults.flatMap((category) => category.results.map((one) => ({ rule: one.ruleId, status: one.status, page: String(one.details?.['pageUrl']).replace(base, '') })));
    expect(named.filter(({ page }) => files.includes(page))).toEqual([]);
    const wrongType = named.filter(({ rule, status }) => rule === 'technical-bad-content-type' && status === 'fail').map(({ page }) => page);
    expect(wrongType.sort()).toEqual(['/html-as-json', '/html-as-text']);

    // Records: status, type, size, who links to it
    const records = auditor.getPageRecords();
    const json = records.find((record) => record.url === `${base}/json`)!;
    expect(json).toMatchObject({ state: 'not-html', statusCode: 200, contentType: 'application/json', sizeBytes: 2, inlinks: 1, indexability: 'not-a-page', title: null, wordCount: null, error: null });
    expect(records.find((record) => record.url === `${base}/moved`)).toMatchObject({ state: 'not-html', firstStatus: 302, finalUrl: `${base}/json` });
    // A link in a feed is not a link of the site's pages
    expect(asked).not.toContain('/from-feed');

    const saved = writer.complete(result);
    const db = getAuditsDatabase();
    const stored = db.getDb().prepare('SELECT url, state, status_code, content_type, size_bytes FROM audit_pages WHERE state = ? ORDER BY url').all('not-html') as Array<{ url: string }>;
    expect(stored).toHaveLength(files.length);
    expect(stored).toContainEqual({ url: `${base}/json`, state: 'not-html', status_code: 200, content_type: 'application/json', size_bytes: 2 });
    expect(getAuditDetail(db, saved.auditId)?.result.coverage).toMatchObject({ notHtml: files.length });
    const target = db.getDb().prepare('SELECT verdict, status FROM audit_link_targets WHERE url = ?').get(`${base}/json`);
    expect(target).toEqual({ verdict: 'ok', status: 200 });
  }, 60_000);

  it('is stored whole by `crawl`, which says so', async () => {
    const { pages, report } = await crawlSite(`${base}/`, getDefaultConfig(), 30);
    expect(pages.find((page) => page.url === `${base}/json`)).toMatchObject({ notHtml: true, context: { html: '{}', statusCode: 200 } });
    expect(crawlWarnings(report, pages.length)).toContain('7 linked URLs are files, not HTML pages; analyze does not score them.');
  }, 60_000);

  it('still turns a start URL that is a file away', async () => {
    const auditor = new Auditor({ measureCwv: false, externalLinks: { enabled: false } });
    await expect(auditor.auditWithCrawl(`${base}/json`, 5, 1)).rejects.toMatchObject({ code: 'non-html' });
  });
});
