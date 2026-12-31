/** An audit's files as they are stored, listed and counted, and what an audit without them says */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { listAuditFiles } from '../../dashboard/files.js';
import { AuditsDatabase } from './index.js';
import { HOST_REFUSED, HOST_STOPPED, OUT_OF_BUDGET, OUT_OF_TIME } from '../../site/file-words.js';
import type { StoredFile } from '../../site/file-records.js';
import { clearFiles, setFilesState } from './file-store.js';
import { countFiles, FILE_CHECKS, FILE_KINDS, FILE_SCOPES, type FileQuery } from './files-model.js';
import { siteReports } from './site-reports.js';
import type { ReportBar, ReportFigure } from './site-reports-model.js';
import { filesOf, makeAuditResult, saveFilesAudit, simpleSpec, tempDatabase } from './test-fixtures.js';
import { saveAuditToDatabase } from '../save-audit.js';

const SITE = 'https://shop.test/';
let t: ReturnType<typeof tempDatabase>;
let db: AuditsDatabase;
let auditId: string;
beforeEach(() => {
  t = tempDatabase();
  db = t.db;
  auditId = saveFilesAudit(db, SITE);
});
afterEach(() => t.cleanup());

const list = (query: FileQuery = {}, id = auditId) => listAuditFiles(db, id, query)!;
const names = (query: FileQuery = {}) => list(query).rows.map(({ url }) => url.replace(SITE, ''));
/** The reports' section on them, beside another audit's */
const filesReport = (id = auditId, against: string | null = null, top = 10) => siteReports(db.getDb(), rowOf(id), { sections: ['files'], against, top }).sections[0]!;
const rowOf = (id = auditId) => db.getAudit(id)!.id;
const rows = (table: string) => db.getDb().prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() as number;

describe('the files of an audit', () => {
  it('are listed once each, with the pages that use them', () => {
    const { rows: found, total, ...answer } = list();
    expect(answer).toMatchObject({ stored: true, complete: true, notice: null, rendered: false, leftOut: 0 });
    expect([total, found.map(({ pages }) => pages)]).toEqual([7, [4, 3, 2, 2, 1, 1, 1]]);
    expect(found[1]).toEqual({
      url: `${SITE}site.css`, kind: 'style', source: 'link', format: 'css', own: true, check: 'ok', status: 200, bytes: 20_000, bytesAtLeast: false, transferBytes: 20_000,
      redirectsTo: `${SITE}site.v2.css`, redirects: 1, redirectStatus: 301, reason: null, pages: 3,
      usedOn: [{ url: SITE, status: 200 }, { url: `${SITE}a`, status: 200 }, { url: `${SITE}b`, status: 200 }],
    });
    expect(list({ file: `${SITE}app.js`, uses: 2, usesOffset: 1 }).rows[0]).toMatchObject({ pages: 4, usedOn: [{ url: `${SITE}a` }, { url: `${SITE}b` }] });
    expect(list({ uses: 0 }).rows[0]).toMatchObject({ pages: 4, usedOn: [] });
  });

  it.each<[FileQuery, string[]]>([
    [{ kind: 'image' }, ['gone.png', '%C3%A7anta.svg', 'big.jpg']],
    [{ check: 'ok' }, ['app.js', 'site.css', '%C3%A7anta.svg', 'big.jpg']],
    [{ check: 'broken' }, ['gone.png']],
    [{ check: 'redirect' }, ['site.css']],
    [{ check: 'unverified' }, ['https://cdn.other.test/lib.js']],
    [{ check: 'not-checked' }, ['private/hidden.js']],
    [{ scope: 'other' }, ['https://cdn.other.test/lib.js']],
    [{ scope: 'own', kind: 'script' }, ['app.js', 'private/hidden.js']],
    [{ search: 'APP' }, ['app.js']],
    [{ status: '4xx' }, ['https://cdn.other.test/lib.js', 'gone.png']],
    [{ status: '404' }, ['gone.png']],
    [{ status: 'none' }, ['private/hidden.js']],
    [{ format: 'css' }, ['site.css']],
    [{ host: 'CDN.other.test' }, ['https://cdn.other.test/lib.js']],
    [{ bytes: '20000-300000' }, ['app.js', 'site.css']],
    [{ bytes: '300001-' }, ['big.jpg']],
    [{ bytes: 'none', kind: 'image' }, ['gone.png', '%C3%A7anta.svg']],
    [{ pages: '3-' }, ['app.js', 'site.css']],
    [{ pages: '2-2' }, ['https://cdn.other.test/lib.js', 'gone.png']],
  ])('are narrowed by %j', (query, expected) => {
    expect(names(query)).toEqual(expected);
    expect(list({ ...query, limit: 1 }).total).toBe(expected.length);
  });

  it('are sorted, what is not known last either way', () => {
    expect(names({ sort: '-bytes' }).slice(0, 3)).toEqual(['big.jpg', 'app.js', 'site.css']);
    expect(names({ sort: 'bytes' }).slice(0, 3)).toEqual(['site.css', 'app.js', 'big.jpg']);
    expect(names({ sort: 'status' }).at(-1)).toBe('private/hidden.js');
    expect(names({ sort: '-status' }).at(-1)).toBe('private/hidden.js');
    expect(names({ sort: 'url', limit: 2, offset: 1 })).toEqual(['%C3%A7anta.svg', 'app.js']);
  });

  it('are counted by kind, check and scope as the list counts them', () => {
    const { cells } = list();
    for (const kind of [undefined, ...FILE_KINDS]) {
      for (const check of [undefined, ...FILE_CHECKS]) {
        for (const scope of [undefined, ...FILE_SCOPES]) expect(countFiles(cells, { kind, check, scope }), `${kind} ${check} ${scope}`).toBe(list({ ...(kind && { kind }), ...(check && { check }), ...(scope && { scope }) }).total);
      }
    }
  });

  it.each([{ kind: 'font' }, { check: 'fine' }, { scope: 'all' }, { sort: 'size' }, { status: 'x' }, { bytes: '9-1' }, { pages: '-' }] as unknown as FileQuery[])('are not narrowed by %j, which is refused', (query) => {
    expect(() => list(query)).toThrow();
  });
});

describe('an audit without its files', () => {
  it('says so, and never that it has none', () => {
    const without = saveAuditToDatabase(makeAuditResult(SITE, simpleSpec(SITE)), { db }).auditId;
    expect(list({}, without)).toMatchObject({ stored: false, total: 0, cells: [], notice: expect.stringContaining('File list not stored for this audit') });
    const report = filesReport(without);
    expect(report.figures.every(({ value, target }) => value === null && target === null)).toBe(true);
    expect([report.charts, report.notes.length]).toEqual([[], 1]);
  });

  it('is one of an older version, whose database opens as before', () => {
    const file = `${t.file}.old`;
    writeFileSync(file, gunzipSync(readFileSync(new URL('./fixtures/audits-8.1.0.db.gz', import.meta.url))));
    const old = AuditsDatabase.open(file);
    expect(listAuditFiles(old, '2026-12-25-43351b')).toMatchObject({ stored: false, notice: expect.stringMatching(/older version.*8\.1\.0/) });
    old.close();
  });

  it('is a crawl that was cut short: its files are listed, and none is said to be checked', () => {
    db.getDb().prepare("UPDATE audits SET status = 'interrupted' WHERE audit_id = ?").run(auditId);
    db.getDb().prepare('UPDATE audit_files SET verdict = NULL, status = NULL').run();
    setFilesState(db.getDb(), rowOf(), 'partial');
    expect(list()).toMatchObject({ stored: true, complete: false, total: 7, notice: expect.stringContaining('was interrupted') });
    expect(list({ check: 'not-checked' }).total).toBe(7);
    const { figures, charts } = filesReport();
    expect(figures.map(({ id, value }) => [id, value])).toEqual([['files', 7], ['images', 3], ['scripts', 3], ['styles', 1], ['broken', null], ['redirected', null], ['unverified', null], ['not-checked', null], ['own', 6]]);
    expect(charts.map(({ id }) => id)).not.toContain('status');
  });
});

describe('what is known only in part', () => {
  /** The audit's files, with these changed */
  const stored = (changes: Record<string, Partial<StoredFile>>) => {
    const files = filesOf(SITE);
    return saveFilesAudit(db, SITE, { ...files, files: files.files.map((file) => ({ ...file, ...changes[file.url.replace(SITE, '')] })) });
  };

  it('is a redirect that leads nowhere: it is among the redirects', () => {
    const id = stored({ 'gone.png': { redirectStatus: 302, redirects: null, reason: 'redirects in a loop' } });
    expect(list({ check: 'redirect' }, id).rows.map(({ url }) => url)).toEqual([`${SITE}site.css`, `${SITE}gone.png`]);
    expect(filesReport(id).figures.find(({ id }) => id === 'redirected')).toMatchObject({ value: 2 });
  });

  it('is a size that was not read to its end: the list and the report say so', () => {
    const id = stored({ 'big.jpg': { bytes: 10_485_760, bytesAtLeast: true } });
    expect(list({ sort: '-bytes', limit: 1 }, id).rows[0]).toMatchObject({ bytes: 10_485_760, bytesAtLeast: true });
    const largest = filesReport(id).charts.find(({ id }) => id === 'largest')!;
    expect([largest.bars[0], largest.bars[1]!.atLeast]).toEqual([expect.objectContaining({ label: `${SITE}big.jpg`, atLeast: true }), undefined]);
    expect(largest.hint).toContain('1 at 10 MB is at least that large: reading stops there');
  });

  it('is what the limits of the checks left out: counted, and named with what raises them', () => {
    const id = stored({ 'app.js': { check: 'not-checked', status: null, bytes: null, reason: OUT_OF_BUDGET } });
    expect([list({}, id).pastLimit, list().pastLimit]).toEqual([1, 0]);
    expect(filesReport(id).notes.join(' ')).toMatch(/1 file was not asked for.*max_urls/);
  });

  it('is what the time limit and a host that stopped left out, counted apart', () => {
    const id = stored({
      'app.js': { check: 'not-checked', status: null, bytes: null, reason: OUT_OF_TIME },
      'site.css': { check: 'not-checked', status: null, bytes: null, reason: HOST_STOPPED },
      'big.jpg': { check: 'not-checked', status: null, bytes: null, reason: HOST_REFUSED },
    });
    expect(list({}, id)).toMatchObject({ pastLimit: 0, outOfTime: 1, hostStopped: 2 });
    const notes = filesReport(id).notes.join(' ');
    expect(notes).toContain('1 file was not asked for, because the file checks were out of time: they get 30 seconds');
    expect(notes).toContain('2 files were not asked for, because their host stopped answering');
  });

  it('is a list that a render could not record to its end: it says that it is a minimum', () => {
    const id = saveFilesAudit(db, SITE, { ...filesOf(SITE), uncounted: 1224 });
    expect([list({}, id).uncounted, list().uncounted]).toEqual([1224, 0]);
    expect(filesReport(id).notes.join(' ')).toContain('This list is not complete: pages loaded 1,224 more images, scripts and stylesheets, past the 500 resources');
  });
});

it('the files go with their audit, and leave the others', () => {
  const other = saveFilesAudit(db, 'https://other.test/');
  const uses = rows('audit_file_uses');
  db.deleteAudit(auditId);
  expect([rows('audit_files'), rows('audit_file_uses')]).toEqual([7, uses / 2]);
  clearFiles(db.getDb(), rowOf(other));
  expect([rows('audit_files'), rows('audit_file_uses')]).toEqual([0, 0]);
});

describe('the report on the files', () => {
  it('has as many files behind each number as the number says', () => {
    const files = filesOf(SITE);
    const before = saveFilesAudit(db, SITE, { ...files, files: files.files.map((file) => ({ ...file, check: 'ok' as const, status: 200, bytes: 5000, redirectsTo: null, redirectStatus: null })) });
    const report = filesReport(auditId, before);
    const targets: Array<ReportFigure | ReportBar> = [...report.figures, ...report.charts.filter(({ unit }) => unit === 'files').flatMap(({ bars, rows: parts = [] }) => [...bars, ...parts.flatMap((part) => part.bars)])];
    expect(targets.length).toBeGreaterThan(40);
    for (const { label, value, previous, target } of targets) {
      if (target?.view !== 'files') throw new Error(`${label} leads nowhere`);
      expect(list(target.query as FileQuery).total, label).toBe(value);
      expect(list(target.query as FileQuery, before).total, label).toBe(previous);
    }
    expect(report.figures.map(({ id, value, previous, tone }) => [id, value, previous, tone])).toEqual([
      ['files', 7, 7, 'neutral'], ['images', 3, 3, 'neutral'], ['scripts', 3, 3, 'neutral'], ['styles', 1, 1, 'neutral'],
      ['broken', 1, 0, 'fail'], ['redirected', 1, 0, 'neutral'], ['unverified', 1, 0, 'neutral'], ['not-checked', 1, 0, 'neutral'], ['own', 6, 6, 'neutral'],
    ]);
  });

  it('has charts whose parts add up, and leads from a large file to that file', () => {
    const { charts } = filesReport(auditId, null, 2);
    for (const { id, bars, total, unit } of charts.filter(({ kind, unit }) => kind !== 'ranking' && unit === 'files')) expect(bars.reduce((sum, { value }) => sum + value, 0), id + unit).toBe(total);
    const largest = charts.find(({ id }) => id === 'largest')!;
    // Red as the list's own "Broken" is, and as a page that answers 4xx
    expect(charts.find(({ id }) => id === 'status')!.bars.filter(({ tone }) => tone !== 'neutral').map(({ id, tone }) => [id, tone])).toEqual([['4xx', 'fail']]);
    expect(largest).toMatchObject({ unit: 'bytes', total: 3, more: 1, bars: [{ value: 2_097_152 }, { value: 300_000 }] });
    expect(names((largest.bars[0]!.target as { query: FileQuery }).query)).toEqual(['big.jpg']);
    expect(charts.find(({ id }) => id === 'hosts')).toMatchObject({ bars: [{ label: 'shop.test', value: 6 }, { label: 'cdn.other.test', value: 1 }] });
    expect(charts.find(({ id }) => id === 'size-image')).toMatchObject({ total: 1, hint: expect.stringContaining('2 without a known size are left out') });
  });

  it('says nothing about the audit before when that one has no list', () => {
    const before = saveAuditToDatabase(makeAuditResult(SITE, simpleSpec(SITE)), { db }).auditId;
    expect(filesReport(auditId, before).figures.map(({ previous }) => previous)).toEqual(Array(9).fill(null));
  });
});
