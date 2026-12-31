/**
 * A finding, a report and a stored score name a page at the address the crawl
 * asked for. The key it is matched by has no slash at the end, and on many
 * servers that address answers with an error or a redirect.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Auditor } from '../audit/auditor.js';
import { getPageDetail } from '../dashboard/pages.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { crawlDiff } from '../storage/audits-db/crawl-diff.js';
import { duplicateGroups } from '../storage/audits-db/duplicate-groups.js';
import { AuditsDatabase } from '../storage/audits-db/index.js';
import type { AuditResult, RuleResult } from '../types.js';

const words = (topic: string) => Array.from({ length: 120 }, (_, i) => `${topic}${i}`).join(' ');
const page = (title: string, text: string, head = '') =>
  `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="About ${title}"><meta property="og:title" content="${title}">${head}</head>` +
  `<body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;

const PAGES: Record<string, string> = {
  '/': page('Home', `${words('home')} <a href="/same-a/">First copy</a> <a href="/same-b/">Second copy</a> <a href="/near-a/">First guide</a> <a href="/near-b/">Second guide</a> <a href="/lone/">click here</a>`),
  '/same-a/': page('Same', words('same')),
  '/same-b/': page('Same', words('same')),
  '/near-a/': page('Guide one', `${words('near')} end`),
  '/near-b/': page('Guide two', `${words('near')} stop`),
  '/lone/': page('Lone', `${words('lone')} <a href="/last/">click here</a>`),
  '/last/': page('Last', words('last')),
};

let server: http.Server;
let base: string;
let result: AuditResult;
let auditor: Auditor;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const html = PAGES[req.url!];
    res.writeHead(html ? 200 : 404, { 'content-type': 'text/html' }).end(req.method === 'HEAD' ? undefined : (html ?? 'gone'));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  auditor = new Auditor({ perHostDelayMs: 0, delayMs: 0, measureCwv: false, categories: ['core', 'content', 'social', 'links'] });
  result = await auditor.auditWithCrawl(`${base}/`, Object.keys(PAGES).length, 3);
});
afterAll(() => new Promise((done) => server.close(done)));

const found = (ruleId: string, path: string): RuleResult =>
  result.categoryResults.flatMap(({ results }) => results).find((one) => one.ruleId === ruleId && (one.details?.['pageUrl'] ?? (one as { pageUrl?: string }).pageUrl) === base + path)!;

it.each([
  ['core-title-unique', '/same-a/', { duplicateUrls: ['/same-b/'] }],
  ['content-duplicate-description', '/same-a/', { duplicateUrls: ['/same-b/'] }],
  ['content-duplicate-h1', '/same-a/', { duplicateUrls: ['/same-b/'] }],
  ['content-duplicate-exact', '/same-a/', { duplicateUrls: ['/same-b/'], duplicateOf: '/same-b/' }],
  ['content-duplicate-near', '/near-a/', { similarUrls: ['/near-b/'], mostSimilarUrl: '/near-b/' }],
  ['social-duplicate-og', '/same-a/', { sameTitleUrls: ['/same-b/'] }],
  ['links-weak-inbound', '/last/', { from: '/lone/' }],
])('%s lists the address that was crawled', (ruleId, path, expected) => {
  const { message, details } = found(ruleId, path);
  for (const [name, value] of Object.entries(expected)) {
    expect(details![name]).toEqual(Array.isArray(value) ? value.map((one) => base + one) : base + value);
  }
  // Nor does the sentence name a key
  for (const url of message.match(/http[^\s),]+/g) ?? []) expect(PAGES).toHaveProperty([url.slice(base.length)]);
});

it('the sentences about one other page name it so', () => {
  expect(found('content-duplicate-exact', '/same-a/').message).toContain(`(matches ${base}/same-b/)`);
  expect(found('content-duplicate-near', '/near-a/').message).toContain(`similar to ${base}/near-b/`);
  expect(found('links-inbound-anchor-text', '/last/').details).toMatchObject({ genericAnchors: [{ from: `${base}/lone/` }] });
});

it('Link Scores are kept by address, so the page they belong to finds its own', () => {
  const urls = Object.keys(PAGES).map((path) => base + path).sort();
  expect(Object.keys(result.extras!.linkScores!).sort()).toEqual(urls);
  expect(result.extras!.linkScoreSummary!.top.map(({ url }) => url).sort()).toEqual(urls);
  const db = AuditsDatabase.open(':memory:');
  const { auditId } = saveAuditToDatabase(result, { db, pages: auditor.getPageRecords() });
  expect(getPageDetail(db, auditId!, `${base}/lone/`)!.linkScore).toBe(result.extras!.linkScores![`${base}/lone/`]);
});

it('an audit stored with keys in its lists compares as unchanged, with the same duplicate groups', () => {
  const db = AuditsDatabase.open(':memory:');
  const asBefore = structuredClone(result);
  const keyed = (value: unknown): unknown =>
    typeof value === 'string'
      ? value.replace(/(http:\/\/127[^\s),]+?)\/(?=$|[\s),])/g, '$1')
      : Array.isArray(value)
        ? value.map(keyed)
        : value && typeof value === 'object'
          ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, /^(pageUrl|url)$/.test(name) ? one : keyed(one)]))
          : value;
  let rewritten = 0;
  for (const { results } of asBefore.categoryResults) {
    for (const one of results) {
      const [message, details] = [one.message, JSON.stringify(one.details)];
      one.message = keyed(one.message) as string;
      if (one.details) one.details = keyed(one.details) as Record<string, unknown>;
      if (one.message !== message || JSON.stringify(one.details) !== details) rewritten++;
    }
  }
  expect(rewritten).toBeGreaterThan(8);
  const idOf = (audit: AuditResult) => {
    const { auditId } = saveAuditToDatabase(audit, { db, pages: auditor.getPageRecords() });
    return db.getDb().prepare('SELECT id FROM audits WHERE audit_id = ?').pluck().get(auditId) as number;
  };
  const [was, now] = [idOf(asBefore), idOf(result)];
  const diff = crawlDiff(db.getDb(), now, was);
  expect(diff.counts()).toMatchObject({ both: Object.keys(PAGES).length, changed: 0 });
  expect(diff.issues().filter(({ appeared, resolved }) => appeared + resolved > 0)).toEqual([]);
  const groups = [was, now].map((id) => duplicateGroups(db.getDb(), id));
  expect(groups[1]).toEqual(groups[0]);
  expect(groups[1]!.kinds.map(({ kind, groups: count }) => [kind, count])).toEqual([['content', 1], ['near', 2], ['title', 1], ['description', 1], ['h1', 1]]);
});
