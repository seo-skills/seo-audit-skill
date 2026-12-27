/**
 * What changed on a page between two stored audits, through the storage
 * layer, the command line and the dashboard's routes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { makeAuditResult, tempDatabase } from '../storage/audits-db/test-fixtures.js';
import { HtmlRecorder } from '../storage/html-recorder.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { createHtmlRoutes } from '../dashboard/html-api.js';
import { createServer } from '../dashboard/server.js';
import { diffStoredPages, listPageVersions, type StoredPageDiff } from './index.js';

const shared = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock('../storage/index.js', async (original) => ({
  ...(await original<typeof import('../storage/index.js')>()),
  getAuditsDatabase: () => shared.db,
  closeAuditsDatabase: () => {},
}));
const { runDiff } = await import('../commands/diff.js');
const { runDbHtml } = await import('../commands/db.js');

const SITE = 'https://shop.test/';
const PAGE = `${SITE}pricing`;
const page = (price: string, build: string) =>
  `<html><head><script src="/_next/static/${build}/main-${build.slice(0, 8)}.js"></script></head><body><h1>Pricing</h1><p>From ${price} a month</p></body></html>`;

let db: AuditsDatabase;
let cleanup: () => void;
let ids: string[];
let clock = 0;

function audit(pages: Record<string, { source: string; rendered?: string }>, crawlsPerSite = 5): string {
  // Audits started in one second have no order a reader could rely on
  const result = { ...makeAuditResult(SITE, { core: { 'core-title-present': [{ pageUrl: SITE, status: 'pass' }] } }) };
  const { auditId } = saveAuditToDatabase(result, { db });
  const at = new Date(Date.UTC(2026, 11, 1, clock++)).toISOString();
  const recorder = HtmlRecorder.begin(db.html, { save: true, rendered: true, crawlsPerSite, maxBytes: 1024 ** 3 }, { auditId, url: SITE, crawl: true })!;
  db.getDb().prepare('UPDATE audits SET started_at = ? WHERE audit_id = ?').run(at, auditId);
  for (const [url, html] of Object.entries(pages)) recorder.add(url, () => html);
  recorder.finish();
  return auditId;
}

let out: string[];
let err: string[];
beforeEach(() => {
  ({ db, cleanup } = tempDatabase());
  shared.db = db;
  ids = [
    audit({ [PAGE]: { source: page('$19', 'aB3dE5fG7hJ9kL') } }),
    audit({ [PAGE]: { source: page('$29', 'zY8xW6vU4tS2rQ'), rendered: '<p>dom</p>' } }),
  ];
  out = [];
  err = [];
  vi.spyOn(console, 'log').mockImplementation((text) => void out.push(String(text)));
  vi.spyOn(console, 'error').mockImplementation((text) => void err.push(String(text)));
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => (out.push(String(text)), true));
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = 0;
  cleanup();
});

describe('a page that is no longer one', () => {
  /** What the crawl of audit `id` got at the page's address */
  const got = (id: string, row: Record<string, unknown>) => {
    const values = { audit_id: db.getAudit(id)!.id, position: 99, url: PAGE, state: 'audited', status_code: 200, redirects: 0, ...row };
    const names = Object.keys(values);
    db.getDb().prepare(`INSERT INTO audit_pages (${names.join(', ')}) VALUES (${names.map((name) => `@${name}`).join(', ')})`).run(values);
  };

  it('says that the address redirects now, and where to', async () => {
    got(ids[0]!, {});
    got(ids[1]!, { redirects: 1, final_url: `${SITE}plans`, redirect_target: `${SITE}plans` });
    await runDiff(PAGE, undefined, undefined, { html: false, raw: false, rendered: false, json: false, context: 3 });
    expect(out.join('\n')).toContain(`In audit ${ids[1]} this address redirected to ${SITE}plans.`);
    expect(diffStoredPages(db, { url: PAGE, auditId: ids[1]! })!.diff!.notice).toContain('redirected to');
  });

  it('says that it answers an error, also when the last audit kept no HTML of it', async () => {
    const last = audit({});
    got(last, { status_code: 404 });
    await runDiff(PAGE, undefined, undefined, { html: false, raw: false, rendered: false, json: false, context: 3 });
    expect(out.join('\n')).toContain(`In audit ${last} this address answered HTTP 404.`);
    expect(diffStoredPages(db, { url: PAGE, auditId: last })!.unavailable).toContain('answered HTTP 404');
  });

  it('says nothing of a page that answered both times', () => {
    for (const id of ids) got(id, { final_url: PAGE });
    expect(diffStoredPages(db, { url: PAGE, auditId: ids[1]! })!.diff!.notice).toBeNull();
  });
});

describe('a page between two audits', () => {
  it('is compared with the last completed audit before that has it', () => {
    const third = audit({ [`${SITE}other`]: { source: 'x' } });
    const fourth = audit({ [`${PAGE}/`]: { source: page('$39', 'aB3dE5fG7hJ9kL') } });
    expect(diffStoredPages(db, { url: PAGE, auditId: ids[1]! })).toMatchObject({
      url: PAGE,
      document: 'source',
      before: { auditId: ids[0], html: 'stored', url: PAGE, status: 'completed' },
      after: { auditId: ids[1] },
      diff: { view: 'text', changed: true, summary: { changed: 1, unchanged: 1 } },
      unavailable: null,
    });
    // Found under its address with a slash, and past the audit that does not have it
    expect(diffStoredPages(db, { url: PAGE, auditId: fourth })).toMatchObject({ before: { auditId: ids[1] }, after: { url: `${PAGE}/` } });
    expect(listPageVersions(db, 'https://me:pw@shop.test/pricing#plans').map((one) => one.auditId)).toEqual([fourth, ids[1], ids[0]]);
    expect(diffStoredPages(db, { url: PAGE, auditId: third })).toMatchObject({ diff: null, unavailable: `Audit ${third} has no HTML of ${PAGE}.` });
    expect(diffStoredPages(db, { url: PAGE, auditId: ids[1]!, against: '2020-01-01-nope' })).toBeNull();
  });

  it('says why there is nothing to compare', () => {
    expect(diffStoredPages(db, { url: PAGE, auditId: ids[0]! })).toMatchObject({ before: null, diff: null, unavailable: 'There is no earlier audit of this site to compare with.' });
    expect(diffStoredPages(db, { url: PAGE, auditId: ids[1]!, document: 'rendered' })!.unavailable).toContain('no rendered DOM of this page');
    const last = audit({ [PAGE]: { source: 'x' } }, 1);
    expect(diffStoredPages(db, { url: PAGE, auditId: last })).toMatchObject({
      before: { auditId: ids[1], html: 'removed', url: null },
      diff: null,
      unavailable: expect.stringContaining('HTML no longer stored for this crawl'),
    });
  });
});

describe('seomator diff', () => {
  const options = { html: false, raw: false, rendered: false, json: false, context: 3 };

  it('prints the last two audits side by side as text, noise left out and counted', async () => {
    await runDiff(PAGE, undefined, undefined, options);
    expect(out.join('\n')).toMatch(new RegExp(`--- ${ids[0]}.*\\n.*\\+\\+\\+ ${ids[1]}`));
    expect(out.join('\n')).toContain('-    2  p: From $19 a month');
    expect(out.join('\n')).toContain('+    2  p: From $29 a month');
    out = [];
    await runDiff(PAGE, ids[0], ids[1], { ...options, html: true });
    expect(out.join('\n')).not.toContain('zY8xW6vU4tS2rQ');
    expect(out.join('\n')).toMatch(/2 differences in 1 line are only what a build or a request changes \(.*\); --raw shows them/);
    out = [];
    // The last audit alone: what it changed
    await runDiff(PAGE, ids[1], undefined, { ...options, html: true, raw: true, json: true });
    const result = JSON.parse(out.join('')) as StoredPageDiff;
    expect(result).toMatchObject({ before: { auditId: ids[0] }, after: { auditId: ids[1] }, diff: { raw: true, summary: { changed: 2 } } });
  });

  it('marks blocks and names changed link targets with --rich, and says without it that there are some', async () => {
    const guide = (level: number, href: string) => ({ source: `<h${level}>Guide</h${level}><ol><li>Read <a href="${href}">this</a></li></ol><p>Same</p>` });
    const [old, now] = [audit({ [PAGE]: guide(2, 'old') }), audit({ [PAGE]: guide(3, '/new') })];
    await runDiff(PAGE, old, now, options);
    expect(out.join('\n')).toContain('No change.');
    expect(out.join('\n')).toContain('2 blocks have the same words but another link target or heading level; --rich shows them.');
    out = [];
    await runDiff(PAGE, old, now, { ...options, rich: true });
    expect(out.join('\n')).toContain('-    1  ## Guide\n+    1  ### Guide');
    expect(out.join('\n')).toContain(`-    2  1. Read this <${SITE}old>\n+    2  1. Read this <${SITE}new>`);
    out = [];
    await runDiff(PAGE, old, now, { ...options, rich: true, json: true });
    expect(JSON.parse(out.join(''))).toMatchObject({ diff: { rich: true, changes: [{ ordinal: 1, rows: 2 }], hunks: [{ rows: { 0: { after: { block: { kind: 'heading', level: 3 } } } } }] } });
  });

  it('fails in words, or as JSON', async () => {
    await runDiff(`${SITE}none`, undefined, undefined, options);
    expect(process.exitCode).toBe(2);
    expect(err.join('\n')).toContain('No stored audit has the HTML of');
    await runDiff(PAGE, 'nope', undefined, { ...options, json: true });
    expect(JSON.parse(out.join(''))).toMatchObject({ error: true, code: 'audit-not-found', exitCode: 2 });
  });

  it('never passes a control character on to the terminal', async () => {
    const evil = audit({ [PAGE]: { source: '<p>\u001b]0;owned\u0007 text \u009b31m</p>' } });
    await runDiff(PAGE, ids[1], evil, options);
    expect(out.join('')).toContain('owned');
    expect(out.join('')).not.toMatch(/\u001b\]|\u0007|\u009b/);
  });
});

describe('seomator db html', () => {
  it('prints a page exactly, writes it to a file, and lists the pages', async () => {
    await runDbHtml(ids[1]!, PAGE, { rendered: false, json: false });
    expect(out.join('')).toBe(page('$29', 'zY8xW6vU4tS2rQ'));
    const file = path.join(path.dirname(db.html.path), 'page.html');
    await runDbHtml(ids[1]!, PAGE, { rendered: true, json: false, output: file });
    expect(fs.readFileSync(file, 'utf8')).toBe('<p>dom</p>');
    out = [];
    await runDbHtml(ids[1]!, undefined, { rendered: false, json: true });
    expect(JSON.parse(out.join(''))).toMatchObject({ state: 'stored', pages: 1, renderedPages: 1, pageList: [{ url: PAGE, rendered: true }] });
    await runDbHtml(ids[1]!, `${SITE}none`, { rendered: false, json: false });
    expect(process.exitCode).toBe(2);
  });
});

describe('the dashboard routes', () => {
  let server: Server;
  beforeEach(async () => {
    ({ server } = createServer({ routes: createHtmlRoutes({ db: () => db }), token: 'token' }));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  });
  afterEach(() => new Promise((done) => server.close(done)));
  const get = async (address: string) => {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${address}`, { headers: { 'X-SEOmator-Token': 'token', connection: 'close' } });
    return (await response.json()) as Record<string, unknown>;
  };
  const on = encodeURIComponent(PAGE);

  it('return the same diff as the command', async () => {
    expect(await get(`/api/audits/${ids[1]}/html/diff?url=${on}&view=html&raw=1&context=1`)).toEqual(
      diffStoredPages(db, { url: PAGE, auditId: ids[1]!, view: 'html', raw: true, context: 1 })
    );
    expect(await get(`/api/audits/${ids[1]}/html/diff?url=${on}&against=${ids[0]}`)).toEqual(diffStoredPages(db, { url: PAGE, auditId: ids[1]! }));
    const rich = await get(`/api/audits/${ids[1]}/html/diff?url=${on}&rich=1`);
    expect(rich).toEqual(diffStoredPages(db, { url: PAGE, auditId: ids[1]!, rich: true }));
    expect(rich).toMatchObject({ diff: { rich: true, changes: [{ id: 'row-1' }] } });
  });

  it('give the whole page to a reader that folds and searches by itself', async () => {
    const whole = (await get(`/api/audits/${ids[1]}/html/diff?url=${on}&rich=1&whole=1`)) as unknown as StoredPageDiff;
    expect(whole).toEqual(diffStoredPages(db, { url: PAGE, auditId: ids[1]!, rich: true, whole: true }));
    expect(whole.diff!.hunks[0]!.rows).toHaveLength(whole.diff!.totals.rows);
    expect(await get(`/api/audits/${ids[0]}/html/lines?url=${on}&rich=1`)).toMatchObject({ lines: [{ text: 'Pricing', block: { kind: 'heading', level: 1 } }, {}] });
  });

  it("return an audit's HTML state, a page's versions and its HTML", async () => {
    expect(await get(`/api/audits/${ids[0]}/html`)).toMatchObject({ auditId: ids[0], state: 'stored', pages: 1, message: null });
    expect(await get(`/api/audits/${ids[0]}/html?url=${on}`)).toMatchObject({ versions: [{ auditId: ids[1] }, { auditId: ids[0] }] });
    expect(await get(`/api/audits/${ids[0]}/html/page?url=${on}`)).toMatchObject({ auditId: ids[0], url: PAGE, kind: 'source', html: page('$19', 'aB3dE5fG7hJ9kL') });
  });

  it('return the lines a diff folded away, and a page to read and search', async () => {
    expect(await get(`/api/audits/${ids[1]}/html/diff?url=${on}&from=0&rows=1`)).toEqual(diffStoredPages(db, { url: PAGE, auditId: ids[1]!, range: { from: 0, count: 1 } }));
    expect(await get(`/api/audits/${ids[0]}/html/lines?url=${on}&count=1`)).toMatchObject({ auditId: ids[0], url: PAGE, kind: 'source', view: 'text', total: 2, lines: [{ text: 'Pricing', tag: 'h1' }] });
    expect(await get(`/api/audits/${ids[0]}/html/lines?url=${on}&view=html&search=MONTH`)).toMatchObject({ view: 'html', total: 1 });
    expect(await get(`/api/audits/${ids[0]}/html/lines?url=${on}&document=rendered`)).toEqual({ unavailable: expect.stringContaining('no rendered DOM') });
  });

  it.each([
    ['/api/audits/nope/html', 'invalid-id'],
    ['/api/audits/2020-01-01-aaaaaa/html', 'not-found'],
    ['ID/html/page', 'invalid-option'],
    ['ID/html/page?url=https://shop.test/none', 'not-found'],
    ['ID/html/lines?url=x&count=9999999', 'invalid-option'],
    ['ID/html/diff?url=x&view=pdf', 'invalid-option'],
    ['ID/html/diff?url=x&rich=yes', 'invalid-option'],
    ['ID/html/diff?url=x&against=nope', 'invalid-id'],
    ['ID/html/diff?url=x&against=2020-01-01-aaaaaa', 'not-found'],
  ])('refuse %s with %s', async (address, code) => {
    expect(await get(address.replace(/^ID/, `/api/audits/${ids[0]}`))).toMatchObject({ error: { code } });
  });
});
