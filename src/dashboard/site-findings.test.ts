/**
 * A finding about the site is on every page of it. When one appears, the
 * comparison says so once and calls no page changed; a page that did change
 * beside it is still listed, and the gates still fail.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gunzipSync } from 'node:zlib';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import '../rules/loader.js';
import { Auditor } from '../audit/auditor.js';
import { runCompare, type CompareOptions } from '../commands/compare.js';
import { isSiteFinding } from '../audit/site-findings.js';
import { AuditWriter } from '../storage/audit-writer.js';
import { AuditsDatabase, closeAuditsDatabase, getAuditsDatabase } from '../storage/index.js';
import { compareChangedPages, compareChanges, comparePage, pairOf } from './comparison.js';
import { comparisonCsv, type ComparisonCsvKind } from './comparison-csv.js';

const PAGES = ['', 'a', 'b', 'c', 'd'];
let server: http.Server;
let base: string;
/** The sitemap lists a URL that redirects */
let redirects = false;
/** Page b has another title */
let edited = false;

function answer(req: http.IncomingMessage, res: http.ServerResponse): void {
  const path = new URL(req.url ?? '/', base).pathname.slice(1);
  const send = (status: number, type: string, body: string, headers = {}) => void res.writeHead(status, { 'content-type': type, ...headers }).end(body);
  if (path === 'robots.txt') return send(200, 'text/plain', `User-agent: *\nDisallow: /private\n\nSitemap: ${base}sitemap.xml\n`);
  if (path === 'sitemap.xml') {
    const urls = [...PAGES, ...(redirects ? ['old'] : [])].map((name) => `<url><loc>${base}${name}</loc></url>`);
    return send(200, 'application/xml', `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`);
  }
  if (path === 'old') return send(301, 'text/html', '', { location: '/a' });
  if (!PAGES.includes(path)) return send(404, 'text/html', '<!doctype html><html lang="en"><title>Not found</title><h1>Not found</h1></html>');
  const title = path === 'b' && edited ? 'Another title for this page' : `Widget page ${path || 'home'} of the shop`;
  send(200, 'text/html; charset=utf-8',
    `<!doctype html><html lang="en"><head><title>${title}</title><link rel="canonical" href="${base}${path}"></head>` +
      `<body><nav>${PAGES.map((to) => `<a href="/${to}">Go to ${to || 'home'}</a>`).join(' ')}</nav><main><h1>Widgets ${path}</h1><p>All about widgets, part ${path}.</p></main></body></html>`);
}

async function crawl(): Promise<string> {
  const run = { crawl: true, maxPages: 20, concurrency: 3, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 30_000 };
  const writer = AuditWriter.begin(base, { db: getAuditsDatabase(), run });
  // The redirecting URL is checked and not crawled: no page is new either
  const auditor = new Auditor({ perHostDelayMs: 0, delayMs: 0, measureCwv: false, crawlSitemapUrls: false, externalLinks: { enabled: false }, recorder: writer });
  const result = await auditor.auditWithCrawl(base, 20, 3);
  return writer.complete(result, { site: auditor.getSiteFiles() }).auditId;
}

async function cli(from: string, to: string, options: Partial<CompareOptions> = {}): Promise<{ text: string; exitCode: number }> {
  const lines: string[] = [];
  const spies = (['log', 'error'] as const).map((name) => vi.spyOn(console, name).mockImplementation((...args: unknown[]) => void lines.push(args.join(' '))));
  try {
    await runCompare(undefined, { json: false, trend: false, failOnRegression: false, from, to, ...options });
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
  const exitCode = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return { text: lines.join('\n').replace(/\u001b\[\d+m/g, ''), exitCode };
}

const csv = (from: string, to: string, kind: ComparisonCsvKind) => {
  const db = getAuditsDatabase();
  return parse([...comparisonCsv(db, pairOf(db, to, from)!, kind)].join(''), { bom: true, columns: true }) as Array<Record<string, string>>;
};
const changed = (from: string, to: string) => compareChangedPages(getAuditsDatabase(), to, from, { limit: -1 })!;
const finding = (from: string, to: string, ruleId = RULE) => compareChanges(getAuditsDatabase(), to, from)!.siteFindings.filter((entry) => entry.ruleId === ruleId);

const RULE = 'crawl-sitemap-non-200';
let home: string;
let previousHome: string | undefined;
let clean: string;
let withFinding: string;
let withEdit: string;
let fixed: string;

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-site-findings-'));
  previousHome = process.env['SEOMATOR_HOME'];
  process.env['SEOMATOR_HOME'] = home;
  server = http.createServer(answer);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  clean = await crawl();
  redirects = true;
  withFinding = await crawl();
  edited = true;
  withEdit = await crawl();
  redirects = false;
  fixed = await crawl();
}, 60_000);

afterAll(async () => {
  await new Promise((done) => server.close(done));
  closeAuditsDatabase();
  if (previousHome === undefined) delete process.env['SEOMATOR_HOME'];
  else process.env['SEOMATOR_HOME'] = previousHome;
  rmSync(home, { recursive: true, force: true });
});

describe('two crawls between which only the sitemap changed', () => {
  it('lists the finding once, with the URL it names', () => {
    expect(finding(clean, withFinding)).toEqual([
      {
        ruleId: RULE, ruleName: 'Non-200 URLs in Sitemap', issueName: 'Remove erroring URLs from the sitemap or fix their responses', categoryId: 'crawl', advisory: false, hosts: [new URL(base).host], change: 'appeared', differs: false,
        before: { status: 'pass', message: null, items: [], pages: 0 },
        after: { status: 'warn', message: expect.stringContaining('1 sitemap URL redirects (3xx)'), items: [{ value: `${base}old`, note: 'answers 301' }], pages: PAGES.length },
      },
    ]);
  });

  it('calls no page changed, in the list, the counts and the export', () => {
    expect(changed(clean, withFinding)).toEqual({ total: 0, pages: [] });
    const { pages } = compareChanges(getAuditsDatabase(), withFinding, clean)!;
    expect(pages).toMatchObject({ both: PAGES.length, changed: 0 });
    expect(Object.values(pages.kinds).every((n) => n === 0)).toBe(true);
    expect(csv(clean, withFinding, 'pages')).toEqual([]);
  });

  it('still has every page the check is stored on', () => {
    const db = getAuditsDatabase();
    const rule = compareChanges(db, withFinding, clean)!.issues.find(({ ruleId }) => ruleId === RULE);
    expect(rule).toMatchObject({ appeared: PAGES.length, after: PAGES.length, site: true });
    expect(csv(clean, withFinding, 'issues').find((row) => row['Rule id'] === RULE)).toMatchObject({ Appeared: String(PAGES.length), 'About the site': 'yes' });
    for (const kinds of [undefined, ['issues-appeared'] as const]) {
      const listed = compareChangedPages(db, withFinding, clean, { ruleId: RULE, ...(kinds && { kinds }) })!;
      expect(listed.total).toBe(PAGES.length);
      expect(listed.pages[0]!.issues).toContainEqual({ ruleId: RULE, change: 'appeared', before: null, after: 'warn', site: true });
    }
    expect(compareChangedPages(db, withFinding, clean, { ruleId: RULE, kinds: ['issues-resolved'] })!.total).toBe(0);
  });

  it('is no change of one page either', async () => {
    const page = comparePage(getAuditsDatabase(), withFinding, clean, `${base}a`)!;
    expect(page.kinds).toEqual([]);
    expect(page.issues.filter(({ change }) => change !== 'stayed').every((issue) => issue.site)).toBe(true);
    const { text } = await cli(clean, withFinding, { page: `${base}a` });
    expect(text).toMatch(new RegExp(`About the site, not a change of this page: .*${RULE} \\(appeared\\)`));
    expect(text).not.toContain('Appeared (');
  });

  it('fails the gates all the same', async () => {
    expect((await cli(clean, withFinding, { failOnNewIssues: true })).exitCode).toBe(1);
    expect((await cli(clean, withFinding, { failOnRegression: true })).exitCode).toBe(1);
    expect((await cli(clean, withFinding, { failOnNewIssues: true, json: true })).exitCode).toBe(1);
  });

  it('prints it for a reader and a script', async () => {
    const { text } = await cli(clean, withFinding);
    expect(text).toContain(`Appeared: ${RULE} pass → warn`);
    expect(text).toContain(`${base}old answers 301`);
    expect(text).toContain('No page changed (5 pages in both audits).');
    const json = JSON.parse((await cli(clean, withFinding, { json: true })).text);
    expect(json.changes.siteFindings).toEqual(JSON.parse(JSON.stringify(compareChanges(getAuditsDatabase(), withFinding, clean)!.siteFindings)));
    expect(json.pages).toEqual({ total: 0, pages: [] });
  });
});

it('lists the page that changed beside it, and only that one', () => {
  const { pages } = changed(clean, withEdit);
  expect(pages.map(({ url }) => url)).toEqual([`${base}b`]);
  expect(pages[0]!.kinds).toEqual(['title']);
  expect(csv(clean, withEdit, 'pages')).toMatchObject([{ URL: `${base}b`, 'Issues appeared': '0', 'Findings about the site that changed': expect.stringContaining(`${RULE}: Appeared`) }]);
  expect(finding(clean, withEdit)).toMatchObject([{ change: 'appeared' }]);
  // Still there: not news, and no page's
  expect(finding(withFinding, withEdit)).toMatchObject([{ change: 'stayed', differs: false }]);
  expect(changed(withFinding, withEdit).pages.map(({ url }) => url)).toEqual([`${base}b`]);
});

it('says once that it is resolved', async () => {
  expect(finding(withEdit, fixed)).toMatchObject([{ change: 'resolved', before: { status: 'warn', items: [{ value: `${base}old` }] }, after: { status: 'pass' } }]);
  expect(changed(withEdit, fixed).total).toBe(0);
  const { text, exitCode } = await cli(withEdit, fixed, { failOnNewIssues: true });
  expect(text).toContain(`Resolved: ${RULE} warn → pass`);
  expect(exitCode).toBe(0);
});

it('reads "not measured" as neither gone nor new', () => {
  const db = getAuditsDatabase();
  const drop = db.getDb().prepare("DELETE FROM audit_rules WHERE rule_id = ? AND audit_id = (SELECT id FROM audits WHERE audit_id = ?)");
  drop.run(RULE, fixed);
  // The stamp of the pair is read from the audit, so another connection sees the change
  const other = AuditsDatabase.open(join(home, 'audits.db'));
  try {
    expect(compareChanges(other, fixed, withEdit)!.siteFindings.find(({ ruleId }) => ruleId === RULE)).toMatchObject({ change: 'not-measured-now', after: { status: 'not-measured' } });
    expect(compareChanges(other, withEdit, fixed)!.siteFindings.find(({ ruleId }) => ruleId === RULE)).toMatchObject({ change: 'measured-now' });
  } finally {
    other.close();
  }
});

it('compares audits stored by 8.1.0 the same way', () => {
  const file = join(home, 'old.db');
  writeFileSync(file, gunzipSync(readFileSync(new URL('../storage/audits-db/fixtures/audits-8.1.0.db.gz', import.meta.url))));
  const db = AuditsDatabase.open(file);
  try {
    const [now, was] = ['2026-12-25-43351b', '2026-12-25-03ebe3'];
    // One check about the site passes in the earlier audit and warns on every page of the later one
    db.getDb().prepare("UPDATE audit_results SET status = 'warn', message = 'A robots.txt problem' WHERE rule_id = 'technical-robots-txt-valid' AND audit_id = (SELECT id FROM audits WHERE audit_id = ?)").run(now);
    db.getDb().prepare("UPDATE audit_results SET status = 'pass' WHERE rule_id = 'technical-robots-txt-valid' AND audit_id = (SELECT id FROM audits WHERE audit_id = ?)").run(was);
    const changes = compareChanges(db, now, was)!;
    expect(changes.siteFindings.filter(({ ruleId }) => ruleId === 'technical-robots-txt-valid')).toMatchObject([{ change: 'appeared', after: { status: 'warn', message: 'A robots.txt problem' } }]);
    const { pages } = compareChangedPages(db, now, was, { kinds: ['issues-appeared', 'issues-resolved', 'issues-severity'], limit: -1 })!;
    expect(pages.every((page) => page.issues.some(({ ruleId, change }) => !isSiteFinding(ruleId) && ['appeared', 'resolved', 'worse', 'lighter'].includes(change)))).toBe(true);
  } finally {
    db.close();
  }
});

it('calls a finding the same when only the wording for its count changed since', async () => {
  const file = join(home, 'reworded.db');
  await getAuditsDatabase().getDb().backup(file);
  const db = AuditsDatabase.open(file);
  try {
    // The sitemap finding is in both audits; the earlier one said it as 9.0.0 did
    const reword = (message: string) =>
      db.getDb().prepare('UPDATE audit_findings SET message = ? WHERE rule_ref = (SELECT r.id FROM audit_rules r JOIN audits a ON a.id = r.audit_id WHERE a.audit_id = ? AND r.rule_id = ?)').run(message, withFinding, RULE).changes;
    const compared = () => compareChanges(db, withEdit, withFinding)!.siteFindings.find(({ ruleId }) => ruleId === RULE)!;
    const today = compared().after!.message!;
    expect(today).toBe('1 sitemap URL redirects (3xx)');
    expect(reword('1 sitemap URL(s) redirect (3xx)')).toBeGreaterThan(0);
  } finally {
    db.close();
  }
  // The stamp of a pair is read once per connection
  const again = AuditsDatabase.open(file);
  try {
    const finding = compareChanges(again, withEdit, withFinding)!.siteFindings.find(({ ruleId }) => ruleId === RULE)!;
    expect(finding).toMatchObject({ change: 'stayed', differs: false, before: { message: '1 sitemap URL(s) redirect (3xx)' }, after: { message: '1 sitemap URL redirects (3xx)' } });
    again.getDb().prepare("UPDATE audit_findings SET message = '2 sitemap URL(s) redirect (3xx)' WHERE message = '1 sitemap URL(s) redirect (3xx)'").run();
  } finally {
    again.close();
  }
  const changed = AuditsDatabase.open(file);
  try {
    expect(compareChanges(changed, withEdit, withFinding)!.siteFindings.find(({ ruleId }) => ruleId === RULE)).toMatchObject({ change: 'stayed', differs: true });
  } finally {
    changed.close();
  }
});
