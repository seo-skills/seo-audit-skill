/**
 * A finding lists 5 broken fragments or 10 broken images. Compare must not miss
 * the sixth: an audit stores them all beside the finding, and of one stored
 * before that it says what is certain and no more.
 */
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import '../rules/loader.js';
import { Auditor } from '../audit/auditor.js';
import { runCompare } from '../commands/compare.js';
import { renderJsonReport } from '../reporters/json.js';
import { AuditWriter } from '../storage/audit-writer.js';
import { closeAuditsDatabase, getAuditsDatabase } from '../storage/index.js';
import { makeAuditResult } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import type { AuditResult } from '../types.js';
import { comparisonCsv } from './comparison-csv.js';
import { compareChanges, comparePage, pairOf } from './comparison.js';

const FRAGMENTS = 'links-broken-fragment';
const IMAGES = 'images-broken';
const names = (word: string, to: number, from = 0) => Array.from({ length: to - from }, (_, i) => `${word}${from + i}`);

let home: string;
let previousHome: string | undefined;
const useHome = () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-cut-'));
  previousHome = process.env['SEOMATOR_HOME'];
  process.env['SEOMATOR_HOME'] = home;
};
const leaveHome = () => {
  closeAuditsDatabase();
  if (previousHome === undefined) delete process.env['SEOMATOR_HOME'];
  else process.env['SEOMATOR_HOME'] = previousHome;
  rmSync(home, { recursive: true, force: true });
};

async function gate(from: string, to: string): Promise<{ code: number; text: string }> {
  const lines: string[] = [];
  const spies = (['log', 'error'] as const).map((name) => vi.spyOn(console, name).mockImplementation((...args: unknown[]) => void lines.push(args.join(' '))));
  try {
    await runCompare(undefined, { from, to, json: false, trend: false, failOnRegression: false, failOnNewIssues: true });
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
  const code = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return { code, text: lines.join('\n') };
}
const ofRule = (after: string, before: string, ruleId: string) => compareChanges(getAuditsDatabase(), after, before)!.issues.find((rule) => rule.ruleId === ruleId)?.addresses;
const onPage = (after: string, before: string, url: string, ruleId: string) => comparePage(getAuditsDatabase(), after, before, url)!.issues.find((issue) => issue.ruleId === ruleId)?.addresses;

describe('an audit made now', () => {
  let site: http.Server;
  let base: string;
  let body: string;
  const audits: AuditResult[] = [];
  const ids: string[] = [];

  /** The page with so many broken fragments and images, the crawl of it stored while it runs and the page alone at its end */
  async function audit(fragments: string[], images: string[], crawl: boolean): Promise<void> {
    body = [...fragments.map((name) => `<a href="#${name}">To ${name}</a>`), ...images.map((name) => `<img src="/${name}.png" alt="A ${name}">`)].join(' ');
    const options = { categories: ['links', 'images'], perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false } };
    if (crawl) {
      const recorder = AuditWriter.begin(base, { db: getAuditsDatabase(), run: { crawl: true } as never });
      const auditor = new Auditor({ ...options, recorder });
      const result = await auditor.auditWithCrawl(base, 5, 1);
      audits.push(result);
      ids.push(recorder.complete(result, { site: auditor.getSiteFiles() }).auditId);
    } else {
      const result = await new Auditor(options).audit(base);
      audits.push(result);
      ids.push(saveAuditToDatabase(result, { db: getAuditsDatabase(), run: { crawl: false } as never }).auditId);
    }
  }

  beforeAll(async () => {
    useHome();
    site = http.createServer((req, res) => {
      const found = req.url === '/';
      res.writeHead(found ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(found ? `<!doctype html><html lang="en"><head><title>Widgets</title></head><body><main><h1>Widgets</h1>${body}</main></body></html>` : 'none');
    });
    await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
    for (const crawl of [true, false]) {
      await audit(names('k', 3), names('g', 3), crawl);
      await audit(names('k', 7), names('g', 12), crawl);
      await audit([...names('k', 6), 'other'], [...names('g', 11), 'other'], crawl);
    }
  }, 60_000);
  afterAll(() => {
    site?.close();
    leaveHome();
  });

  it.each([['a crawl', 0], ['one page', 3]])('names every new one, past what a finding lists: %s', async (_, first) => {
    const [three, more, swapped] = ids.slice(first) as [string, string, string];
    expect(ofRule(more, three, FRAGMENTS)).toEqual({ pages: 1, pagesWithAdded: 1, pagesUnknown: 0, added: 4, gone: 0, whyUnknown: null });
    expect(ofRule(more, three, IMAGES)).toMatchObject({ added: 9, gone: 0, pagesUnknown: 0 });
    expect(onPage(more, three, base, FRAGMENTS)).toEqual({ added: ['#k3', '#k4', '#k5', '#k6'], gone: [] });
    expect((await gate(three, more)).code).toBe(1);
    // As many as before, and the one that changed is in neither list
    expect(onPage(swapped, more, base, FRAGMENTS)).toEqual({ added: ['#other'], gone: ['#k6'] });
    expect(onPage(swapped, more, base, IMAGES)).toEqual({ added: [`${base}other.png`], gone: [`${base}g11.png`] });
  });

  it.each([1, 4])('lists as many examples as before in the result, the report and the details (audit %i)', (index) => {
    const result = audits[index]!;
    const found = (ruleId: string) => result.categoryResults.flatMap((category) => category.results).find((row) => row.ruleId === ruleId)!;
    expect(found(FRAGMENTS).details).toMatchObject({ brokenCount: 7, brokenFragments: names('k', 5) });
    expect(found(IMAGES).details!['brokenImages']).toHaveLength(10);
    // Other checks may name the image: these two findings must read as they did
    const printed = (JSON.parse(renderJsonReport(result)) as AuditResult).categoryResults.flatMap((category) => category.results);
    for (const ruleId of [FRAGMENTS, IMAGES]) {
      const row = printed.find((one) => one.ruleId === ruleId)!;
      expect(Object.keys(row).sort()).toEqual(['details', 'message', 'ruleId', 'score', 'status', 'weight']);
      expect(JSON.stringify(row)).not.toMatch(/g1[01]\.png|"k[56]"/);
    }
    const stored = getAuditsDatabase().getDb().prepare(
      'SELECT r.rule_id AS rule, f.details_json AS details, f.addresses_json AS addresses FROM audit_findings f JOIN audit_rules r ON r.id = f.rule_ref JOIN audits a ON a.id = r.audit_id WHERE a.audit_id = ? AND f.addresses_json IS NOT NULL ORDER BY rule'
    ).all(ids[index]) as Array<{ rule: string; details: string; addresses: string }>;
    // Only the two findings whose own list is cut have it
    expect(stored.map(({ rule, addresses }) => [rule, JSON.parse(addresses).length])).toEqual([[IMAGES, 12], [FRAGMENTS, 7]]);
    expect(stored[0]!.details).not.toContain('g11.png');
  });
});

describe('an audit stored before that', () => {
  beforeEach(useHome);
  afterEach(leaveHome);

  const PAGE = 'https://shop.test/a';
  /** A finding that counted `broken` and lists the first five */
  const save = (broken: string[], leftToScript = 0) =>
    saveAuditToDatabase(
      makeAuditResult(PAGE, { links: { [FRAGMENTS]: [{ pageUrl: PAGE, status: 'warn', details: { brokenCount: broken.length, brokenFragments: broken.slice(0, 5), ...(leftToScript && { leftToScript }) } }] } }),
      { db: getAuditsDatabase(), run: { crawl: true } as never }
    ).auditId;
  const between = (before: string, after: string) => onPage(after, before, PAGE, FRAGMENTS);

  it('has new ones for certain where the earlier list is whole: those listed, and as many more as the count rose', async () => {
    const [three, seven] = [save(names('k', 3)), save(names('k', 7))];
    expect(between(three, seven)).toEqual({ added: ['#k3', '#k4'], gone: [], addedUnnamed: 2, unknown: 'the later audit did not keep all of the addresses' });
    expect(ofRule(seven, three, FRAGMENTS)).toMatchObject({ pages: 1, pagesWithAdded: 1, pagesUnknown: 1, added: 2, addedUnnamed: 2 });
    const { code, text } = await gate(three, seven);
    expect(code).toBe(1);
    expect(text).toContain('2 addresses broken now, at least 2 more broken now, not stored which');
    // The other way round they are gone, and no gate fails
    expect(between(seven, three)).toEqual({ added: [], gone: ['#k3', '#k4'], goneUnnamed: 2, unknown: 'the earlier audit did not keep all of the addresses' });
    expect((await gate(seven, three)).code).toBe(0);
  });

  it('has as many new ones as the count rose where neither list is whole, and names none', async () => {
    const [seven, nine] = [save(names('k', 7)), save(names('k', 9).reverse())];
    expect(between(seven, nine)).toEqual({ added: [], gone: [], addedUnnamed: 2, unknown: 'neither audit kept all of the addresses' });
    expect((await gate(seven, nine)).code).toBe(1);
    const { issues, pages } = Object.fromEntries((['issues', 'pages'] as const).map((kind) => [kind, parse([...comparisonCsv(getAuditsDatabase(), pairOf(getAuditsDatabase(), nine, seven)!, kind)].join(''), { bom: true, columns: true })])) as Record<string, Array<Record<string, string>>>;
    expect([issues![0]!, pages![0]!].map((row) => row['More broken now, not stored which (at least)'])).toEqual(['2', '2']);
  });

  it('says that it is not known, and so does the gate it passes, where nothing is certain', async () => {
    const [seven, others] = [save(names('k', 7)), save(names('z', 7))];
    expect(between(seven, others)).toEqual({ added: [], gone: [], unknown: 'neither audit kept all of the addresses' });
    const { code, text } = await gate(seven, others);
    expect(code).toBe(0);
    expect(text).toContain('whether an address is newly broken cannot be told');
    expect(text).toContain(`${FRAGMENTS}: 1 page, neither audit kept all of the addresses`);
    // A gate that could look at everything has nothing to add
    const [two, one] = [save(names('k', 2)), save(names('k', 1))];
    expect((await gate(two, one)).text).not.toContain('cannot be told');
  });

  it('does not count as new what the earlier crawl may have met and left open', () => {
    const [before, after] = [save(names('k', 2), 3), save(names('k', 5))];
    expect(between(before, after)).toEqual({ added: [], gone: [], unknown: 'one of the crawls could not check every address on the page' });
    expect(between(before, save(names('k', 7)))).toMatchObject({ added: [], addedUnnamed: 2 });
  });
});
