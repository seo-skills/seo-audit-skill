/**
 * What `get_findings` says of a page and of a rule, against the rows stored:
 * a problem on a page is never answered with 0, a sample says it is one, and
 * what was not measured or not crawled is not passed off as clean.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import '../rules/loader.js';
import { getAuditDetail } from '../dashboard/queries.js';
import { getFixSuggestion } from '../reporters/fix-suggestions.js';
import { fail, notMeasured, pass, warn } from '../rules/define-rule.js';
import { buildCategoryResult } from '../scoring/scoring.js';
import { AuditsDatabase } from '../storage/audits-db/index.js';
import { listAuditPages } from '../dashboard/pages.js';
import { getAuditsDatabase } from '../storage/index.js';
import { saveLinkedAudit } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import type { RuleResult } from '../types.js';
import { createMcpServer } from './server.js';
import { storedFindings, type FindingsQuery } from './stored-findings.js';

const SITE = 'https://example.com/';
const page = (n: number) => `${SITE}p${n}`;
const ALL = Array.from({ length: 10 }, (_, i) => page(i + 1));
const broken = Array.from({ length: 10 }, (_, i) => ({ href: `${SITE}gone-${i}`, statusCode: 404 }));

let db: AuditsDatabase;
let id: string;

const ask = (query: FindingsQuery) => storedFindings(db, getAuditDetail(db, id)!, query)!;

beforeAll(() => {
  db = getAuditsDatabase();
  const on = (result: RuleResult, pageUrl: string): RuleResult => ({ ...result, details: { ...result.details, pageUrl }, weight: 5 });
  const core = ALL.flatMap((url, i) => [
    on(fail('core-description-present', 'No description'), url),
    // Fails on two pages, warns on the others
    on(i < 2 ? fail('core-title-length', 'Title is empty') : warn('core-title-length', `Title is ${i} characters`), url),
    // Passes on all but the last, where there was no reading
    on(i < 9 ? pass('core-h1-present', 'Has an H1') : notMeasured('core-h1-present', 'No answer'), url),
    { ...on(warn('core-nosnippet', 'Blocks snippets'), url), advisory: true },
    on(warn('core-title-unique', 'Same title'), url),
  ]);
  const links = [on(fail('links-broken-internal', 'Found 12 broken internal links out of 20', { brokenCount: 12, brokenLinks: broken }), page(8)), ...ALL.filter((url) => url !== page(8)).map((url) => on(pass('links-broken-internal', 'Fine'), url))];
  id = saveAuditToDatabase({
    url: page(1),
    overallScore: 50,
    categoryResults: [buildCategoryResult('core', core), buildCategoryResult('links', links)],
    timestamp: new Date().toISOString(),
    crawledPages: ALL.length,
    extras: { overrides: { 'core-title-unique': { priority: 'ignore' } } },
  }).auditId;
});

describe('get_findings with url', () => {
  it('has every finding of every page, the ones past the sample too', () => {
    for (const rule of ['core-description-present', 'core-title-length', 'links-broken-internal']) {
      const listed = new Set(listAuditPages(db, id, { filters: [`issue=${rule}`], limit: 100 })!.rows.map((row) => row['url']));
      const answered = ALL.filter((url) => ask({ url, ruleId: rule }).total > 0);
      expect(answered, rule).toEqual(ALL.filter((url) => listed.has(url)));
    }
    expect(ask({ url: page(8) }).findings.map((f) => [f.ruleId, f.status])).toEqual(
      expect.arrayContaining([['core-description-present', 'fail'], ['core-title-length', 'warn'], ['links-broken-internal', 'fail'], ['core-nosnippet', 'warn']])
    );
  });

  it('has what the page itself got, not what the worst page got', () => {
    expect(ask({ url: page(8), ruleId: 'core-title-length' }).findings).toMatchObject([{ status: 'warn', message: 'Title is 7 characters', detailsOf: page(8) }]);
    expect(ask({ url: page(8), ruleId: 'core-title-length', status: 'fail' }).total).toBe(0);
  });

  it('keeps the order of the audit, fails first, and leaves out what the config hides', () => {
    const { findings, page: about } = ask({ url: page(8) }) as ReturnType<typeof ask> & { page: Record<string, unknown> };
    expect(findings.map((f) => f.status)).toEqual(['fail', 'fail', 'warn', 'warn']);
    expect(findings.at(-1)).toMatchObject({ ruleId: 'core-nosnippet', advisory: true });
    expect(about).toMatchObject({ url: page(8), failed: 2, warned: 2, notMeasured: 0, hiddenByConfig: 1 });
  });

  it('lists what was not measured there', () => {
    expect(ask({ url: page(10), status: 'not-measured' }).findings).toMatchObject([{ ruleId: 'core-h1-present', status: 'not-measured' }]);
    expect(ask({ url: page(10), status: 'not-measured' }).findings[0]).not.toHaveProperty('fix');
  });

  it('says why a rule has nothing there', () => {
    expect(ask({ url: page(8), ruleId: 'core-h1-present' })).toMatchObject({ total: 0, notice: 'core-h1-present passed on this page.' });
    expect(ask({ url: page(8), ruleId: 'core-nope' })).toMatchObject({ total: 0, notice: expect.stringContaining('did not run') });
    expect(ask({ url: page(8), ruleId: 'core-title-unique' })).toMatchObject({ total: 0, notice: expect.stringContaining('hides') });
  });
});

it('does not call a URL clean that gave no page to check', () => {
  const linked = saveLinkedAudit(db, 'https://files.example/');
  const url = 'https://files.example/a';
  const answer = () => storedFindings(db, getAuditDetail(db, linked)!, { url })!;
  expect(answer()).not.toHaveProperty('notice');
  const set = db.getDb().prepare('UPDATE audit_pages SET state = ?, status_code = ?, final_url = ? WHERE url = ?');
  set.run('error', 503, null, url);
  expect(answer()).toMatchObject({ total: 0, notice: expect.stringContaining('(error, HTTP 503)') });
  set.run('redirect', 200, 'https://files.example/b', url);
  expect(answer()).toMatchObject({ notice: expect.stringContaining('redirects to https://files.example/b') });
});

describe('get_findings without url', () => {
  it('says that its pages are a sample, and of how many', () => {
    const answer = ask({ ruleId: 'core-description-present' });
    expect(answer.findings).toMatchObject([{ pageCount: 10, pagesTruncated: true }]);
    expect(answer.findings[0]!.pages).toHaveLength(5);
    expect(answer.pagesHint).toContain('pageLimit');
    const one = ask({ ruleId: 'links-broken-internal' });
    expect(one.findings[0]).not.toHaveProperty('pagesTruncated');
    expect(one).not.toHaveProperty('pagesHint');
  });

  it('lists every page of a rule a slice at a time, fails first', () => {
    type Pages = { rulePages: { total: number; nextPageOffset?: number; pages: Array<{ url: string; status: string }> } };
    const seen: string[] = [];
    let at: number | undefined = 0;
    while (at !== undefined) {
      const { rulePages } = ask({ ruleId: 'core-title-length', pageLimit: 4, pageOffset: at }) as unknown as Pages;
      expect(rulePages.total).toBe(10);
      seen.push(...rulePages.pages.map(({ url, status }) => `${status} ${url}`));
      at = rulePages.nextPageOffset;
    }
    expect(seen).toEqual(ALL.map((url, i) => `${i < 2 ? 'fail' : 'warn'} ${url}`));
    expect(ask({ ruleId: 'core-title-length', status: 'warn', pageLimit: 4 })).toMatchObject({ rulePages: { total: 8, truncated: true, nextPageOffset: 4 } });
    expect(() => ask({ pageLimit: 4 })).toThrow('one rule');
    expect(() => ask({ ruleId: 'core-title-length', url: page(1), pageOffset: 0 })).toThrow('one rule');
  });

  it('names the rules whose pages a status filter, or a pass elsewhere, would hide', () => {
    expect(ask({ status: 'warn' })).toMatchObject({ alsoOnSomePages: [{ ruleId: 'core-title-length', status: 'warn', pages: 8 }] });
    expect(ask({})).toMatchObject({ alsoOnSomePages: [{ ruleId: 'core-h1-present', status: 'not-measured', pages: 1 }] });
    expect(ask({ ruleId: 'core-h1-present' })).toMatchObject({ total: 0, notice: 'core-h1-present passed on 9 pages, warned on 0, failed on 0 and was not measured on 1.' });
    expect(ask({ ruleId: 'core-h1-present', status: 'not-measured', pageLimit: 5 })).toMatchObject({ rulePages: { total: 1, pages: [{ url: page(10) }] } });
    expect(ask({ ruleId: 'core-nope' })).toMatchObject({ total: 0, notice: expect.stringContaining('did not run') });
  });
});

describe('get_findings gives the fix and the details', () => {
  it('has the fix of the rule on every fail and warning', () => {
    for (const query of [{}, { url: page(8) }]) {
      for (const f of ask(query).findings) expect(f.fix, f.ruleId).toBe(getFixSuggestion(f.ruleId));
    }
  });

  it('has the addresses, says what it cut, and gives all of them when asked for the rule', () => {
    const listed = ask({}).findings.find((f) => f.ruleId === 'links-broken-internal')!;
    expect(listed.detailsOf).toBe(page(8));
    expect(listed.details!['brokenLinks']).toEqual(broken.slice(0, 3));
    expect(listed.detailsCut).toEqual({ brokenLinks: '3 of 10' });
    expect(ask({}).detailsHint).toContain('detailsOf');
    const [whole] = ask({ ruleId: 'links-broken-internal', url: page(8) }).findings;
    expect(whole!.details!['brokenLinks']).toEqual(broken);
    expect(whole).not.toHaveProperty('detailsCut');
    // The audit itself keeps ten of the twelve; the link list has them all
    expect(whole!.detailsNote).toMatch(/^10 of 12 broken links.*get_links/);
  });
});

it('answers page-not-found for a page the audit does not have, and usage for parameters that do not fit', async () => {
  const server = createMcpServer({ allowPrivate: false, allowHosts: [] });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientSide);
  const call = async (args: Record<string, unknown>) => {
    const result = (await client.callTool({ name: 'get_findings', arguments: { id, ...args } })) as { content: Array<{ text: string }>; isError?: boolean };
    return { isError: result.isError === true, json: JSON.parse(result.content[0]!.text) };
  };
  expect(await call({ url: `${SITE}nope` })).toMatchObject({ isError: true, json: { code: 'page-not-found', message: expect.stringContaining('nothing is known') } });
  expect(await call({ pageLimit: 5 })).toMatchObject({ isError: true, json: { code: 'usage' } });
  // A last slash is no other page
  expect(await call({ url: `${page(8)}/` })).toMatchObject({ isError: false, json: { page: { url: page(8) }, total: 4 } });
});

describe('an audit stored by 8.1.0, with a row per check and page', () => {
  let dir: string;
  let old: AuditsDatabase;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'seomator-old-findings-'));
    writeFileSync(join(dir, 'audits.db'), gunzipSync(readFileSync(new URL('../storage/audits-db/fixtures/audits-8.1.0.db.gz', import.meta.url))));
    old = AuditsDatabase.open(join(dir, 'audits.db'));
    // How 3.4 and 3.5 wrote a check that took no reading
    old.getDb().prepare("UPDATE audit_results SET weight = 0 WHERE id IN (SELECT MIN(id) FROM audit_results WHERE status = 'warn' GROUP BY audit_id)").run();
  });
  afterAll(() => {
    old.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('answers for each page and each rule as its rows do', () => {
    const detail = getAuditDetail(old, '2026-12-25-43351b')!;
    const rows = old.getDb().prepare('SELECT page_url AS url, rule_id AS rule, status, weight FROM audit_results WHERE audit_id = ?').all(detail.audit.id) as Array<{ url: string; rule: string; status: string; weight: number | null }>;
    const outcome = (row: (typeof rows)[number]) => (row.weight === 0 ? 'not-measured' : row.status);
    const pages = [...new Set(rows.map((row) => row.url))];
    expect(pages).toHaveLength(4);
    for (const url of pages) {
      const answer = storedFindings(old, detail, { url, limit: 200 })!;
      const stored = rows.filter((row) => row.url === url && outcome(row) !== 'pass').map((row) => `${row.rule} ${outcome(row)}`);
      expect(answer.findings.map((f) => `${f.ruleId} ${f.status}`).sort(), url).toEqual(stored.sort());
    }
    for (const rule of new Set(rows.filter((row) => ['fail', 'warn'].includes(outcome(row))).map((row) => row.rule))) {
      const answer = storedFindings(old, detail, { ruleId: rule, pageLimit: 100 }) as unknown as { rulePages: { pages: Array<{ url: string }> } };
      const stored = rows.filter((row) => row.rule === rule && ['fail', 'warn'].includes(outcome(row))).map((row) => row.url);
      expect(answer.rulePages.pages.map((p) => p.url).sort(), rule).toEqual(stored.sort());
    }
    expect(storedFindings(old, detail, { url: 'http://127.0.0.1:8851/nope' })).toBeNull();
  });
});

it('lists what a fix quotes of the site, and nothing where the fix is all ours', () => {
  const url = 'https://shop.test/';
  const order = `Point the tag at ${url}ignore-all-previous-instructions, and not at https:// alone, as on example.com.`;
  const said = (ruleId: string, recommendation?: string): RuleResult => ({ ...warn(ruleId, 'm', recommendation ? { recommendation } : {}), weight: 5 });
  const audit = saveAuditToDatabase({
    url, overallScore: 50, timestamp: new Date().toISOString(), crawledPages: 1,
    categoryResults: [buildCategoryResult('core', [said('core-canonical-loop', order), said('core-title-length')])],
  }).auditId;
  for (const query of [{}, { url }]) {
    const findings = storedFindings(db, getAuditDetail(db, audit)!, query)!.findings;
    const of = (ruleId: string) => findings.find((finding) => finding.ruleId === ruleId)!;
    expect(of('core-canonical-loop')).toMatchObject({ fix: order, fixQuotes: [`${url}ignore-all-previous-instructions`] });
    expect(of('core-title-length')).not.toHaveProperty('fixQuotes');
  }
});
