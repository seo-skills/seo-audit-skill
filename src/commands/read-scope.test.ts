/**
 * An answer without a row says how much of the site it is about, and a site is
 * found by its name with or without `www.`, with a word on which one was read.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../rules/loader.js';
import { listAuditFiles } from '../dashboard/files.js';
import { listAllLinks } from '../dashboard/links.js';
import { readScope, storedBy } from '../dashboard/read-scope.js';
import { closeAuditsDatabase, getAuditsDatabase } from '../storage/index.js';
import { saveFilesAudit, saveLinkedAudit, simpleSpec, makeAuditResult } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { findSite } from '../storage/site.js';
import { getVersion } from '../version.js';
import { runCompare } from './compare.js';
import { runLinks } from './links.js';
import { runPages } from './pages.js';
import { runReport } from './report.js';
import { runDuplicates, runFiles, runFolders } from './site-views.js';

const SITE = 'https://shop.test/';
let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'seomator-scope-'));
  process.env['SEOMATOR_HOME'] = home;
});
afterEach(() => {
  closeAuditsDatabase();
  delete process.env['SEOMATOR_HOME'];
  rmSync(home, { recursive: true, force: true });
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

/** What a command writes to stdout and to stderr */
async function printed(run: () => Promise<void>) {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((text) => void out.push(String(text)));
  vi.spyOn(console, 'error').mockImplementation((text) => void err.push(String(text)));
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => (out.push(String(text)), true));
  await run();
  vi.restoreAllMocks();
  const code = process.exitCode;
  process.exitCode = undefined;
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const update = (id: string, set: string) => getAuditsDatabase().getDb().prepare(`UPDATE audits SET ${set} WHERE audit_id = ?`).run(id);
const onePage = (id: string) => update(id, `pages_audited = 1, run_json = '{"crawl":false}'`);
const ONE = 'read one page, so this says nothing about the rest of the site';

type Format = 'table' | 'json' | 'csv';
const LINKED: Record<string, (format: Format) => Promise<void>> = {
  'links --broken': (format) => runLinks('shop.test', { format, broken: true, search: 'nothing-has-this' }),
  'links --all': (format) => runLinks('shop.test', { format, all: true, search: 'nothing-has-this' }),
  'links --in': (format) => runLinks(`${SITE}a`, { format, in: true, search: 'nothing-has-this' }),
  pages: (format) => runPages('shop.test', { format, filter: [], search: 'nothing-has-this', delimiter: 'comma' } as never),
  folders: (format) => runFolders('shop.test', { format, delimiter: 'comma', affected: true }),
};

describe('an answer without a row', () => {
  it.each(Object.keys(LINKED))('says in every format that the audit is of one page: %s', async (name) => {
    onePage(saveLinkedAudit(getAuditsDatabase(), SITE));
    const run = LINKED[name]!;
    expect((await printed(() => run('table'))).out).toContain(ONE);
    expect(JSON.parse((await printed(() => run('json'))).out).scope).toContain(ONE);
    const csv = await printed(() => run('csv'));
    expect(csv.err).toContain(ONE);
    expect(csv.out).not.toContain(ONE);
  });

  it('says it of the files too', async () => {
    onePage(saveFilesAudit(getAuditsDatabase(), SITE));
    const ask = (format: Format) => printed(() => runFiles('shop.test', { format, delimiter: 'comma', search: 'nothing-has-this' }));
    expect((await ask('table')).out).toContain(ONE);
    expect(JSON.parse((await ask('json')).out).scope).toContain(ONE);
    expect((await ask('csv')).err).toContain(ONE);
  });

  it('says it of the duplicates of a crawl', async () => {
    const auditId = saveLinkedAudit(getAuditsDatabase(), SITE);
    update(auditId, "status = 'interrupted', pages_audited = 2");
    const said = 'This crawl was interrupted after 2 pages, so this is not said of the whole site.';
    const ask = (format: Format) => printed(() => runDuplicates(auditId, { format, delimiter: 'comma', search: 'nothing-has-this' }));
    expect((await ask('table'))).toMatchObject({ out: expect.stringContaining(said), err: '' });
    expect(JSON.parse((await ask('json')).out).scope).toBe(said);
    expect((await ask('csv')).err).toContain(said);
  });

  it('says nothing of it when there is a row', async () => {
    onePage(saveLinkedAudit(getAuditsDatabase(), SITE));
    const table = await printed(() => runLinks('shop.test', { format: 'table', broken: true }));
    expect(table.out).toContain('1 broken URL');
    expect(table.out).not.toContain(ONE);
    expect(JSON.parse((await printed(() => runLinks('shop.test', { format: 'json', broken: true }))).out)).not.toHaveProperty('scope');
  });

  it('counts the linked URLs nobody checked beside "no broken link"', async () => {
    const id = saveLinkedAudit(getAuditsDatabase(), SITE);
    onePage(id);
    getAuditsDatabase().getDb().prepare("UPDATE audit_link_targets SET verdict = 'not-checked', status = NULL WHERE verdict = 'broken'").run();
    const { out } = await printed(() => runLinks('shop.test', { format: 'table', broken: true }));
    expect(out).toContain('No broken link was found.');
    expect(out).toContain('1 of its 2 linked URLs was not checked.');
  });

  it('tells a whole crawl from one that was cut short', () => {
    const of = (more: object) => readScope({ run: { crawl: true } as never, pagesAudited: 1200, status: 'completed', extras: null, ...more });
    expect(of({})).toBe('This crawl read 1,200 pages.');
    expect(of({ status: 'interrupted' })).toBe('This crawl was interrupted after 1,200 pages, so this is not said of the whole site.');
    expect(of({ extras: { completion: { state: 'completed-with-gaps', notFetched: 7 }, coverageDetail: { pageLimit: { limit: 1200, notCrawled: 3400 } } } })).toBe(
      'This crawl read 1,200 pages, not the whole site: 3,400 more URLs were past its page limit and 7 it knew of were not fetched.'
    );
    expect(of({ run: null, pagesAudited: 1 })).toContain(ONE);
    expect(of({ run: null, pagesAudited: 0 })).toContain('read no page');
    expect(of({ pagesAudited: 0, status: 'interrupted' })).toBe('This crawl read no page, so this says nothing about the site.');
  });
});

describe('a site asked for with www. and stored without it, or the other way round', () => {
  it.each([['www.shop.test', SITE], ['shop.test', 'https://www.shop.test/']])('is found by every command as %s', async (asked, stored) => {
    saveLinkedAudit(getAuditsDatabase(), stored);
    const { auditId } = getAuditsDatabase().getLatestAudit(new URL(stored).host)!;
    const said = `No audit of ${asked} is stored. This is ${new URL(stored).host}.`;
    const options = { format: 'json', delimiter: 'comma' } as const;
    for (const run of [
      () => runReport(asked, { list: false, format: 'json' }),
      () => runLinks(asked, { format: 'json', broken: true }),
      () => runLinks(`https://${asked}/a`, { format: 'json' }),
      () => runPages(asked, { ...options, filter: [] } as never),
      () => runFolders(asked, options),
    ]) {
      const { code, out, err } = await printed(run);
      expect(code).toBeUndefined();
      expect(out).toContain(auditId);
      expect(err).toContain(said);
    }
    // Named by its id, there is nothing to explain
    expect((await printed(() => runFolders(auditId, options))).err).toBe('');
  });

  it('has its page found under either name', async () => {
    const id = saveLinkedAudit(getAuditsDatabase(), SITE);
    const page = await printed(() => runReport(id, { list: false, format: 'json', url: 'https://www.shop.test/' }));
    expect([page.code, JSON.parse(page.out).page?.url ?? JSON.parse(page.out).url]).toEqual([undefined, SITE]);
    const other = await printed(() => runReport(id, { list: false, format: 'json', url: 'https://www.else.test/' }));
    expect(JSON.parse(other.out).code).toBe('other-site');
  });

  it('is compared too', async () => {
    for (const _ of [1, 2]) saveAuditToDatabase(makeAuditResult(SITE, simpleSpec(SITE)), { db: getAuditsDatabase() } as never);
    const { code, out, err } = await printed(() => runCompare('www.shop.test', { json: true, trend: false, failOnRegression: false }));
    expect(code ?? 0).toBe(0);
    expect(JSON.parse(out)).toBeTruthy();
    expect(err).toContain('This is shop.test.');
  });

  it('is not taken for the other when both are stored, or for another port', () => {
    const db = getAuditsDatabase();
    saveLinkedAudit(db, SITE);
    saveLinkedAudit(db, 'https://www.shop.test/');
    expect([findSite(db, 'shop.test'), findSite(db, 'www.shop.test')]).toEqual([{ domain: 'shop.test', ports: [] }, { domain: 'www.shop.test', ports: [] }]);
    expect(findSite(db, 'www.shop.test:8443')).toEqual({ domain: 'www.shop.test:8443', ports: ['www.shop.test'] });
    expect(findSite(db, 'blog.shop.test')).toEqual({ domain: 'blog.shop.test', ports: [] });
  });
});

describe('an audit without a list', () => {
  it('is not called one of an older version when it is of the one that runs', () => {
    const db = getAuditsDatabase();
    const id = saveLinkedAudit(db, SITE);
    update(id, 'links_state = NULL, files_state = NULL');
    const notices = () => [listAllLinks(db, id, {})!.notice, listAuditFiles(db, id)!.notice];
    for (const notice of notices()) expect(notice).toContain(`stored by an earlier build of SEOmator ${getVersion()}.`);
    update(id, "engine_version = '8.1.0'");
    for (const notice of notices()) expect(notice).toContain('stored by an older version (SEOmator 8.1.0).');
    expect(storedBy(null)).toBe('an older version');
  });
});
