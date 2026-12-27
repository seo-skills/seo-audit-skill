/**
 * The pages' HTML beside an audit: stored once per distinct document, for the
 * last crawls of a site, up to a size, and never at the cost of an audit.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, statSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import Database from 'better-sqlite3';
import '../rules/loader.js';
import { Auditor } from '../audit/auditor.js';
import type { PlaywrightFetchResult } from '../crawler/playwright-fetcher.js';
import { getAuditDetail } from '../dashboard/queries.js';
import { AuditsDatabase } from './audits-db/index.js';
import { makeAuditResult, tempDatabase } from './audits-db/test-fixtures.js';
import { AuditWriter } from './audit-writer.js';
import { HtmlRecorder } from './html-recorder.js';
import type { HtmlPolicy } from './html-store.js';
import { findInterrupted, RunJournal } from './run-journal.js';
import { saveAuditToDatabase } from './save-audit.js';

const PAGES = 8;
const policy: HtmlPolicy = { save: true, rendered: true, crawlsPerSite: 5, maxBytes: 1024 ** 3 };
const options = { perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false } } as const;

let server: http.Server;
let base: string;
/** Put on page 3, so a test can change one page */
let edit = '';
const bodyOf = (n: number) =>
  `<!doctype html><html lang="en"><head><title>Page ${n}</title></head><body><main><h1>Page ${n}</h1><p>Çok güzel ${`Words of page ${n}. `.repeat(200)}${n === 3 ? edit : ''}</p>` +
  `${Array.from({ length: PAGES }, (_, i) => `<a href="/p/${i}">Page ${i}</a>`).join(' ')}</main></body></html>`;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const match = /^\/(?:p\/(\d+))?$/.exec(req.url ?? '');
    if (!match) return void res.writeHead(404, { 'content-type': 'text/html' }).end('<!doctype html><title>x</title>');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(bodyOf(Number(match[1] ?? 0)));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => server?.close());

const cleanups: Array<() => void> = [];
afterEach(() => {
  edit = '';
  cleanups.splice(0).forEach((cleanup) => cleanup());
});
function open() {
  const t = tempDatabase();
  cleanups.push(t.cleanup);
  return t;
}

async function crawl(db: AuditsDatabase, html: HtmlPolicy | undefined = policy, extra: ConstructorParameters<typeof Auditor>[0] = {}) {
  const writer = AuditWriter.begin(base, { db, ...(html && { html }) });
  const auditor = new Auditor({ ...options, categories: ['core'], ...extra, recorder: writer });
  return writer.complete(await auditor.auditWithCrawl(base, PAGES, 2), { pages: auditor.getPageRecords() });
}

/** An audit with HTML of the given size per page, stored without a crawl */
function stored(db: AuditsDatabase, url: string, pages: string[], html: Partial<HtmlPolicy> = {}, crawl = true) {
  const saved = saveAuditToDatabase(makeAuditResult(url, { core: { 'core-title-present': [{ pageUrl: url, status: 'pass' }] } }), { db });
  const recorder = HtmlRecorder.begin(db.html, { ...policy, ...html }, { auditId: saved.auditId, url, crawl })!;
  pages.forEach((page, i) => recorder.add(`${url}${i}`, () => ({ source: page })));
  recorder.finish();
  return { ...saved, recorder };
}
const state = (db: AuditsDatabase, auditId: string) => db.html.status(auditId).state;

describe('the HTML of a crawl', () => {
  it('is stored as served, for every page, and once for pages that did not change', async () => {
    const { db } = open();
    const first = await crawl(db);
    const pages = db.listPages(first.id, { limit: -1 }).pages;
    expect(pages.length).toBe(PAGES);
    for (const page of pages) {
      const n = Number(/\/p\/(\d+)$/.exec(page.url)?.[1] ?? 0);
      expect(db.html.page(first.auditId, page.url)).toMatchObject({ html: bodyOf(n), rawBytes: Buffer.byteLength(bodyOf(n)) });
    }
    const status = db.html.status(first.auditId);
    expect(status).toMatchObject({ state: 'stored', pages: PAGES, renderedPages: 0, message: null });
    expect(status.storedBytes).toBeLessThan(status.rawBytes / 5);

    const before = db.html.stats()!;
    edit = 'A new sentence.';
    const second = await crawl(db);
    // One changed page is the only new document
    expect(db.html.stats()).toMatchObject({ audits: 2, pages: before.pages * 2, documents: before.documents + 1 });
    expect(db.html.page(first.auditId, `${base}p/3`)!.html).not.toContain('A new sentence.');
    expect(db.html.page(second.auditId, `${base}p/3`)!.html).toContain('A new sentence.');
  }, 60_000);

  it('keeps the rendered DOM beside it on a run that renders, unless told not to', async () => {
    const { db } = open();
    const browserFetcher = async () => ({ html: '<!doctype html><title>x</title><p>Drawn by a script</p>', cwv: {} }) as unknown as PlaywrightFetchResult;
    const both = await crawl(db, policy, { measureCwv: true, browserFetcher });
    expect(db.html.status(both.auditId)).toMatchObject({ pages: PAGES, renderedPages: PAGES });
    expect(db.html.page(both.auditId, `${base}p/1`, 'rendered')!.html).toContain('Drawn by a script');
    expect(db.html.page(both.auditId, `${base}p/1`)!.html).toBe(bodyOf(1));
    const one = await crawl(db, { ...policy, rendered: false }, { measureCwv: true, browserFetcher });
    expect(db.html.status(one.auditId)).toMatchObject({ pages: PAGES, renderedPages: 0 });
    expect(db.html.page(one.auditId, `${base}p/1`, 'rendered')).toBeNull();
  }, 60_000);

  it('is not stored when saving it is off, and no file is made', async () => {
    const { db } = open();
    const saved = await crawl(db, { ...policy, save: false });
    expect(existsSync(db.html.path)).toBe(false);
    expect(db.html.status(saved.auditId)).toMatchObject({ state: 'not-stored', message: 'HTML was not stored for this audit' });
    expect(db.html.page(saved.auditId, base)).toBeNull();
    expect(db.html.stats()).toBeNull();
  }, 60_000);

  it('is complete, each page once, after an interrupted crawl is resumed', async () => {
    const { db } = open();
    const controller = new AbortController();
    const writer = AuditWriter.begin(base, { db, html: policy });
    const journal = RunJournal.create(db, writer.auditId, {})!;
    let kept = 0;
    const recorder = {
      page: writer.page.bind(writer),
      html: (...args: Parameters<AuditWriter['html']>) => {
        writer.html(...args);
        if (++kept === 3) controller.abort();
      },
    };
    await expect(new Auditor({ ...options, recorder, answers: journal, signal: controller.signal }).auditWithCrawl(base, PAGES, 1)).rejects.toThrow();
    writer.interrupt();
    journal.close();
    expect(db.html.status(writer.auditId)).toMatchObject({ state: 'stored' });
    expect(db.html.status(writer.auditId).pages).toBeLessThan(PAGES);

    const found = findInterrupted(db, base)!;
    const again = AuditWriter.resume(found, { db, html: policy })!;
    const result = await new Auditor({ ...options, recorder: again, answers: found.journal }).auditWithCrawl(base, PAGES, 1);
    again.complete(result);
    found.journal.remove();
    expect(db.html.pages(again.auditId).map((page) => page.url).sort()).toEqual(db.listPages(found.id, { limit: -1 }).pages.map((page) => page.url).sort());
    // "/" and "/p/0" are one document
    expect(db.html.stats()).toMatchObject({ audits: 1, pages: PAGES, documents: PAGES - 1 + (db.html.pages(again.auditId).some((p) => p.url.endsWith('/p/0')) ? 0 : 1) });
  }, 60_000);

  it('follows the audit when page by page storing failed and it was stored whole', async () => {
    const { db } = open();
    const writer = AuditWriter.begin(base, { db, html: policy });
    db.getDb().exec('ALTER TABLE audit_findings RENAME TO elsewhere');
    const auditor = new Auditor({ ...options, recorder: writer });
    const result = await auditor.auditWithCrawl(base, PAGES, 1);
    writer.flush();
    db.getDb().exec('ALTER TABLE elsewhere RENAME TO audit_findings');
    const saved = writer.complete(result, { pages: auditor.getPageRecords() });
    expect(saved.auditId).not.toBe(writer.auditId);
    expect(db.html.status(saved.auditId)).toMatchObject({ state: 'stored', pages: PAGES });
    expect(db.html.stats()!.audits).toBe(1);
  }, 60_000);

  it('goes in from two crawls at once', async () => {
    const { db, file } = open();
    const other = AuditsDatabase.open(file);
    cleanups.push(() => other.close());
    const [a, b] = await Promise.all([crawl(db), crawl(other)]);
    expect(db.html.status(a.auditId)).toMatchObject({ state: 'stored', pages: PAGES });
    expect(db.html.status(b.auditId)).toMatchObject({ state: 'stored', pages: PAGES });
  }, 60_000);

  it('waits while another process holds the file, and goes in after', () => {
    const { db } = open();
    stored(db, 'https://other.test/', ['<p>x</p>']);
    const { auditId } = saveAuditToDatabase(makeAuditResult('https://a.test/', {}), { db });
    const recorder = HtmlRecorder.begin(db.html, policy, { auditId, url: 'https://a.test/', crawl: true })!;
    const holder = new Database(db.html.path);
    cleanups.push(() => holder.close());
    holder.exec('BEGIN IMMEDIATE');
    recorder.add('https://a.test/1', () => ({ source: '<p>one</p>' }));
    recorder.add('https://a.test/2', () => ({ source: '<p>x</p>' }));
    expect(db.html.status(auditId).pages).toBe(0);
    holder.exec('COMMIT');
    recorder.finish();
    expect(recorder.problem).toBeUndefined();
    expect(db.html.page(auditId, 'https://a.test/1')!.html).toBe('<p>one</p>');
    expect(db.html.page(auditId, 'https://a.test/2')!.html).toBe('<p>x</p>');
  });
});

describe('a document', () => {
  it('comes back exactly, whatever is in it', () => {
    const { db } = open();
    const odd = ['', 'plain', 'İstanbul 日本 🎉\r\n\t\0', 'half a pair \uD83D here'];
    const { auditId } = stored(db, 'https://a.test/', odd);
    odd.forEach((html, i) => expect(db.html.page(auditId, `https://a.test/${i}`)!.html).toBe(html));
  });

  it('is filed under its address without credentials', () => {
    const { db } = open();
    const { auditId, recorder } = stored(db, 'https://a.test/', []);
    recorder.add('https://user:secret@a.test/x', () => ({ source: 'x' }));
    expect(db.html.page(auditId, 'https://a.test/x')!.html).toBe('x');
  });

  it.skipIf(process.platform === 'win32')('is in a file only its owner reads', () => {
    const { db } = open();
    stored(db, 'https://a.test/', ['x']);
    expect(statSync(db.html.path).mode & 0o777).toBe(0o600);
  });
});

describe('what is kept', () => {
  const noise = (kb: number) => randomBytes(kb * 512).toString('hex');

  it('is the last five crawls of each site; an older audit stays and says why its HTML is gone', async () => {
    const { db } = open();
    const other = stored(db, 'https://other.test/', ['<p>other</p>']);
    const audits = [];
    for (let i = 0; i < 6; i++) {
      edit = `Edition ${i}.`;
      audits.push(await crawl(db));
    }
    expect(audits.map(({ auditId }) => state(db, auditId))).toEqual(['removed', ...Array(5).fill('stored')]);
    expect(state(db, other.auditId)).toBe('stored');
    const first = audits[0]!;
    expect(db.html.status(first.auditId)).toMatchObject({ pages: 0, removedReason: 'newer-crawls', message: expect.stringMatching(/^HTML no longer stored for this crawl/) });
    expect(db.html.page(first.auditId, `${base}p/3`)).toBeNull();
    // Its audit opens as before
    expect(getAuditDetail(db, first.auditId)!.result.categoryResults.length).toBeGreaterThan(0);
    expect(db.listPages(first.id).total).toBe(PAGES);
    // The document only it had is gone, the shared ones are not
    expect(db.html.stats()).toMatchObject({ audits: 6, removedAudits: 1, pages: 5 * PAGES + 1 });
    expect(db.html.page(audits[1]!.auditId, `${base}p/1`)!.html).toBe(bodyOf(1));
  }, 60_000);

  it('does not count single pages, or interrupted crawls, against complete ones', () => {
    const { db } = open();
    const complete = stored(db, 'https://a.test/', ['1']);
    for (let i = 0; i < 6; i++) stored(db, 'https://a.test/', [`page ${i}`], {}, false);
    for (let i = 0; i < 6; i++) {
      const cut = stored(db, 'https://a.test/', [`cut ${i}`]);
      db.getDb().prepare("UPDATE audits SET status = 'interrupted' WHERE audit_id = ?").run(cut.auditId);
    }
    stored(db, 'https://a.test/', ['2']);
    expect(state(db, complete.auditId)).toBe('stored');
    expect(db.html.stats()).toMatchObject({ audits: 2 + 5 + 5, removedAudits: 2 });
  });

  it('is at most the size limit: the oldest HTML goes first, of any site', () => {
    const { db } = open();
    const limit = { maxBytes: 700 * 1024 };
    // Hex of random bytes compresses to half: about 100 KB each
    const audits = Array.from({ length: 8 }, (_, i) => stored(db, `https://site${i}.test/`, [noise(200)], limit));
    const states = audits.map(({ auditId }) => state(db, auditId));
    const kept = states.filter((s) => s === 'stored').length;
    expect(kept).toBeGreaterThanOrEqual(4);
    expect(kept).toBeLessThan(8);
    expect(states).toEqual([...Array(8 - kept).fill('removed'), ...Array(kept).fill('stored')]);
    expect(db.html.status(audits[0]!.auditId).removedReason).toBe('size-limit');
    expect(statSync(db.html.path).size).toBeLessThanOrEqual(limit.maxBytes);
    expect(db.getAuditCount()).toBe(8);
  });

  it('stops at the limit when only the running crawl is left, and says pages are missing', () => {
    const { db } = open();
    const { auditId, recorder } = stored(db, 'https://a.test/', Array.from({ length: 10 }, () => noise(200)), { maxBytes: 500 * 1024 });
    expect(recorder.problem).toContain('html_max_mb');
    const status = db.html.status(auditId);
    expect(status.state).toBe('partial');
    expect(status.pages).toBeGreaterThan(1);
    expect(status.pages).toBeLessThan(10);
    expect(status.message).toContain(`only ${status.pages} pages`);
  });

  it('never takes the HTML of a crawl that is still running', () => {
    const { db } = open();
    const running = AuditWriter.begin('https://run.test/', { db, html: policy });
    running.html('https://run.test/', () => ({ source: noise(200) }));
    stored(db, 'https://a.test/', [noise(200)], { maxBytes: 150 * 1024 });
    expect(state(db, running.auditId)).toBe('stored');
    running.interrupt();
  });

  it('gives the space back to the disk, and goes with a deleted audit', () => {
    const { db } = open();
    const big = stored(db, 'https://a.test/', Array.from({ length: 20 }, () => noise(200)));
    const small = stored(db, 'https://a.test/', ['small']);
    const size = statSync(db.html.path).size;
    expect(db.deleteAudit(big.auditId)).toBe(true);
    expect(statSync(db.html.path).size).toBeLessThan(size / 10);
    expect(state(db, big.auditId)).toBe('not-stored');
    expect(db.html.page(small.auditId, 'https://a.test/0')!.html).toBe('small');
  });

  it('drops HTML whose audit another version of SEOmator deleted', () => {
    const { db } = open();
    const gone = stored(db, 'https://a.test/', ['one']);
    db.getDb().prepare('DELETE FROM audits WHERE audit_id = ?').run(gone.auditId);
    stored(db, 'https://b.test/', ['two']);
    expect(db.html.stats()).toMatchObject({ audits: 1, removedAudits: 0, documents: 1 });
  });
});

describe('a database from before HTML was stored', () => {
  it('opens as it was, and says "not stored"', () => {
    const { db, file } = open();
    const old = saveAuditToDatabase(makeAuditResult('https://a.test/', { core: { 'core-title-present': [{ pageUrl: 'https://a.test/', status: 'pass' }] } }), { db });
    db.close();
    const again = AuditsDatabase.open(file);
    cleanups.push(() => again.close());
    expect(getAuditDetail(again, old.auditId)).not.toBeNull();
    expect(state(again, old.auditId)).toBe('not-stored');
    expect(existsSync(again.html.path)).toBe(false);
    stored(again, 'https://a.test/', ['new']);
    expect(state(again, old.auditId)).toBe('not-stored');
  });
});
