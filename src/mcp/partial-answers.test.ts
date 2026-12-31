/**
 * Where an answer is not the whole of something, or cannot be told, an agent
 * has to read that in the answer itself: half a crawl, a list the audit cut,
 * addresses that could not be compared, a cursor that leads nowhere, and lists
 * of rules between a crawl and one page.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import '../rules/loader.js';
import { getAuditsDatabase } from '../storage/index.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { makeAuditResult, saveLinkedAudit, type PageOutcome, type RuleSpec } from '../storage/audits-db/test-fixtures.js';
import { compareStored } from '../dashboard/comparison.js';
import { getVersion } from '../version.js';
import { createMcpServer } from './server.js';

const SITE = 'https://shop.test/';
const ALL = Array.from({ length: 12 }, (_, i) => `${SITE}p${i}`);
const every = (status: PageOutcome['status'], details?: Record<string, unknown>): PageOutcome[] => ALL.map((pageUrl) => ({ pageUrl, status, message: 'Said', ...(details && { details }) }));
const list = (n: number) => Array.from({ length: n }, (_, i) => i);
/** Rules only one of the two audits has */
const own = (name: string, n: number) => Object.fromEntries(list(n).map((i) => [`perf-${name}-${i}`, every('warn')]));
const images = { brokenCount: 12, brokenImages: list(10).map((i) => ({ src: `${SITE}${i}.png`, status: 404 })) };
const fragments = { brokenCount: 7, brokenFragments: list(5).map((i) => `f${i}`), brokenLinks: list(5).map((i) => ({ href: `#f${i}`, fragment: `f${i}` })) };

let mcp: Client;
let before: string;
let after: string;

const save = (spec: RuleSpec, score: number) => saveAuditToDatabase(makeAuditResult(SITE, spec, score), { run: { crawl: true } as never }).auditId;
const texts = async (name: string, args: Record<string, unknown>): Promise<string[]> =>
  ((await mcp.callTool({ name, arguments: args })) as { content: Array<{ text: string }> }).content.map(({ text }) => text);
const call = async (name: string, args: Record<string, unknown>): Promise<any> => JSON.parse((await texts(name, args))[0]!);

beforeAll(async () => {
  getAuditsDatabase();
  const same = { 'core-title-length': every('warn') };
  before = save({ core: same, images: { 'images-broken': every('fail', images) }, links: { 'links-broken-fragment': every('fail', fragments) }, perf: own('old', 8) }, 60);
  after = save({ core: same, images: { 'images-broken': every('fail', images) }, links: { 'links-broken-fragment': every('fail', fragments) }, perf: own('new', 47) }, 60);
  const server = createMcpServer({ allowPrivate: false, allowHosts: [] });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  mcp = new Client({ name: 'test', version: '1.0.0' });
  await mcp.connect(clientSide);
});

describe('compare_audits', () => {
  it('names the rules whose addresses cannot be compared, and does not count them as unchanged', async () => {
    const { changes } = await call('compare_audits', { a: after, b: before });
    expect(changes.addressesUnknown.map((rule: any) => [rule.ruleId, rule.pages]).sort()).toEqual([['images-broken', 12], ['links-broken-fragment', 12]]);
    for (const rule of changes.addressesUnknown) expect(rule.why).toBeTruthy();
    // The title alone is the same in both; the rules of one audit alone are listed
    expect(changes.issuesUnchanged).toBe(1);
    expect((await call('compare_audits', { a: after, b: before, ruleId: 'images-broken', issue: 'stayed' })).pages.total).toBe(12);
  });

  it('has the start of a long list of rules, says so, and gives all of it a slice at a time', async () => {
    const whole = JSON.parse(JSON.stringify(compareStored(getAuditsDatabase(), after, before)!.rules));
    expect(whole.added).toHaveLength(47);
    const answer = await call('compare_audits', { a: after, b: before });
    expect(answer.rulesTotal).toEqual({ regressed: 0, improved: 0, added: 47, removed: 8 });
    expect(answer.rulesCut).toEqual({ added: '5 of 47', removed: '5 of 8' });
    expect(answer.rulesHint).toContain('ruleList');
    expect(answer.rules.added).toEqual(whole.added.slice(0, 5));
    const read: unknown[] = [];
    for (let at: number | undefined = 0; at !== undefined; ) {
      const slice = await call('compare_audits', { a: after, b: before, ruleList: 'added', ruleOffset: at, ruleLimit: 20 });
      expect(slice).toMatchObject({ rulesTotal: { added: 47 }, notices: expect.any(Array) });
      read.push(...slice.rules.added);
      at = slice.nextRuleOffset;
    }
    expect(read).toEqual(whole.added);
    expect((await call('compare_audits', { a: after, b: before, ruleId: 'perf-new-46' })).rules.added).toHaveLength(1);
    expect(await call('compare_audits', { a: after, b: before, ruleOffset: 5 })).toMatchObject({ code: 'usage' });
    expect(await call('compare_audits', { a: after, b: before, ruleList: 'added', limit: 5 })).toMatchObject({ code: 'usage' });
  });
});

describe('get_findings', () => {
  it('says that the audit kept fewer images and fragments than it counted', async () => {
    const { findings } = await call('get_findings', { id: after, url: ALL[0] });
    const note = (ruleId: string) => findings.find((f: any) => f.ruleId === ruleId).detailsNote;
    expect(note('images-broken')).toMatch(/^10 of 12 in brokenImages/);
    expect(note('links-broken-fragment')).toMatch(/^5 of 7 in brokenFragments/);
    expect(note('links-broken-fragment')).not.toContain('brokenLinks');
    // Where the rest is, and never that there is no such place
    expect(note('images-broken')).toContain('get_audit_files with check "broken"');
    expect(note('links-broken-fragment')).toContain(`compare_audits with url "${ALL[0]}"`);
    for (const { detailsNote = '' } of findings) expect(detailsNote).not.toMatch(/not named anywhere|kept no more/);
    expect(note('core-title-length')).toBeUndefined();
  });

  it('says that the audit did not finish, with and without a url, and more so when it read nothing', async () => {
    const id = save({ core: { 'core-title-length': every('warn') } }, 60);
    expect(await call('get_findings', { id })).not.toHaveProperty('notice');
    const db = getAuditsDatabase().getDb();
    db.prepare("UPDATE audits SET status = 'interrupted' WHERE audit_id = ?").run(id);
    for (const query of [{ id }, { id, url: ALL[0] }]) {
      expect(await call('get_findings', query)).toMatchObject({ total: 1, auditStatus: 'interrupted', pagesAudited: 12, notice: expect.stringContaining('interrupted after 12 pages') });
    }
    const empty = saveAuditToDatabase(makeAuditResult(SITE, {}, 0), { run: { crawl: true } as never }).auditId;
    db.prepare("UPDATE audits SET status = 'interrupted', pages_audited = 0 WHERE audit_id = ?").run(empty);
    expect(await call('get_findings', { id: empty })).toMatchObject({ total: 0, auditStatus: 'interrupted', pagesAudited: 0, notice: expect.stringContaining('before any page was audited') });
  });
});

it('refuses a cursor that cannot be read or is past the end, in every tool that takes one', async () => {
  const linked = saveLinkedAudit(getAuditsDatabase(), 'https://links.example/');
  for (const [name, args] of [['get_findings', { id: after }], ['compare_audits', { a: after, b: before }], ['get_links', { id: linked }]] as const) {
    for (const cursor of ['abc', '-1', '5x', '9999']) expect(await call(name, { ...args, cursor }), `${name} ${cursor}`).toMatchObject({ code: 'usage' });
    expect(await call(name, { ...args, cursor: '0' }), name).not.toHaveProperty('code');
  }
  expect(await call('get_findings', { id: after, ruleId: 'core-title-length', pageOffset: 12 })).toMatchObject({ code: 'usage' });
  expect(await call('compare_audits', { a: after, b: before, issueOffset: 999 })).toMatchObject({ code: 'usage' });
  expect(await call('compare_audits', { a: after, b: before, ruleList: 'removed', ruleOffset: 8 })).toMatchObject({ code: 'usage' });
});

it('get_audit says which audit it is of, and how much of the site it read', async () => {
  const [report, source] = await texts('get_audit', { id: after });
  expect(report).toContain(`audit="${after}"`);
  expect(JSON.parse(source!)).toMatchObject({
    source: {
      auditId: after,
      engineVersion: getVersion(),
      status: 'completed',
      startedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
      scope: { kind: 'crawl', pagesAudited: 12 },
      previousAuditId: before,
      tools: { compare: { tool: 'compare_audits', arguments: { a: after, b: before } } },
    },
  });
});
