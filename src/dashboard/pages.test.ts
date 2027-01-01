/**
 * An audit's page list: filters and views find the right pages, the command
 * line and the API give the same rows, a CSV survives a real parser, and one
 * page's details say what is stored and what is not.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parse } from 'csv-parse/sync';
import '../rules/loader.js';
import { AuditsDatabase } from '../storage/audits-db/index.js';
import { makeAuditResult, tempDatabase, type PageOutcome } from '../storage/audits-db/test-fixtures.js';
import { PAGE_FIELDS, PAGE_VIEWS, describePageFilter, parsePageFilter, type PageQuery } from '../storage/audits-db/page-explorer-model.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import type { PageRecord } from '../site/page-record.js';
import { csvRecord } from '../shared/csv.js';
import type { PagesOptions } from '../commands/pages.js';
import type { PageLink } from '../site/page-links.js';
import { listAllLinks } from './links.js';
import { createServer } from './server.js';
import { createPageRoutes } from './pages-api.js';
import { getPageDetail, getPagesOverview, listAuditPages, pagesCsv } from './pages.js';

const shared = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock('../storage/index.js', async (original) => ({
  ...(await original<typeof import('../storage/index.js')>()),
  getAuditsDatabase: () => shared.db,
  closeAuditsDatabase: () => {},
}));
const { runPages } = await import('../commands/pages.js');

const SITE = 'https://shop.test/';
function record(position: number, url: string, facts: Partial<PageRecord> = {}): PageRecord {
  return {
    position, url: `${SITE}${url}`, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null,
    contentType: 'text/html; charset=utf-8', depth: 1, indexability: 'indexable', indexabilityReason: null, nofollow: false,
    title: `Title ${url}`, description: `About ${url}`, h1: `H1 ${url}`, canonical: null, lang: 'en', pageKind: 'article', wordCount: 400 + position,
    responseMs: 100 + position, sizeBytes: 1000, images: 1, inlinks: 2, outlinks: 3, externalLinks: 0, inSitemap: true, contentHash: `c${url}`, mainHash: `m${url}`,
    render: 'off', lcpMs: null, cls: null, inpMs: null, fcpMs: null, ttfbMs: null, tbtMs: null, domNodes: 900, metrics: {}, ...facts,
  };
}

const HOSTILE = 'He said "hi",\r\nthen left; twice';
const PAGES: PageRecord[] = [
  record(0, '', { title: 'Ana sayfa: İğne ve ÜRÜN çeşitleri', depth: 0 }),
  record(1, 'a,b', { title: HOSTILE, metrics: { title_length: 31 } }),
  record(2, 'formula', { title: "=cmd|' /C calc'!A0", h1: ' +1', description: '-2+3', wordCount: 120 }),
  record(3, 'twin-1', { contentHash: 'same', title: 'Twin' }),
  record(4, 'twin-2', { contentHash: 'same', title: 'Twin', inSitemap: false }),
  record(5, 'twin-3', { contentHash: 'same', title: 'Twin', indexability: 'canonicalised', indexabilityReason: 'canonical names twin-1' }),
  record(6, 'gone', { statusCode: 404, firstStatus: 404, indexability: 'error', indexabilityReason: 'HTTP 404', title: null, h1: null, wordCount: null, inSitemap: null }),
  record(7, 'old', { firstStatus: 301, redirects: 1, redirectTarget: `${SITE}new`, finalUrl: `${SITE}new` }),
  record(8, 'dead', { state: 'error', statusCode: 0, firstStatus: 0, error: 'timed out', indexability: 'error', indexabilityReason: 'timed out', title: null, h1: null, description: null, wordCount: null, responseMs: null, inlinks: null }),
  record(9, 'slow', { responseMs: 2400, lcpMs: 3120.4567, cls: 0.05, title: '', metrics: { title_length: 0 } }),
];
const on = (url: string, status: PageOutcome['status'], message?: string): PageOutcome => ({ pageUrl: `${SITE}${url}`, status, ...(message && { message }), ...(status === 'not-measured' && { weight: 0 }) });
const RULES = {
  core: {
    'core-title-present': PAGES.filter((page) => page.state === 'audited').map((page) => on(page.url.slice(SITE.length), page.title ? 'pass' : 'fail')),
    'core-h1-present': [on('gone', 'warn'), on('slow', 'pass')],
  },
  perf: { 'cwv-lcp': [on('slow', 'warn', 'LCP is 3.12s'), on('', 'not-measured')] },
};

let db: AuditsDatabase;
let cleanup: () => void;
let auditId: string;
beforeEach(() => {
  ({ db, cleanup } = tempDatabase());
  shared.db = db;
  ({ auditId } = saveAuditToDatabase(makeAuditResult(SITE, RULES), { db, pages: PAGES }));
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  cleanup();
});

const names = (query: PageQuery) => listAuditPages(db, auditId, query)!.rows.map((row) => row.url.slice(SITE.length));
const filtered = (...filters: string[]) => names({ filters });

describe('filtering', () => {
  it.each<[string, string[]]>([
    ['status=4xx,5xx', ['gone']],
    ['status=301', ['old']],
    ['final_status!=200', ['gone']],
    ['status:empty', ['dead']],
    ['word_count<300', ['formula']],
    ['word_count<=120', ['formula']],
    ['title:empty', ['gone', 'dead', 'slow']],
    ['title~TWIN', ['twin-1', 'twin-2', 'twin-3']],
    ['title~ürün', ['']],
    ['title~urun', ['']],
    ['title~igne', ['']],
    ['title=Twin', ['twin-1', 'twin-2', 'twin-3']],
    ['title~%', []],
    ['url!~twin', ['', 'a,b', 'formula', 'gone', 'old', 'dead', 'slow']],
    ['title~hi",', ['a,b']],
    ['indexability=redirect,canonicalised', ['twin-3', 'old']],
    ['in_sitemap=no', ['twin-2']],
    ['in_sitemap:empty', ['gone']],
    ['lcp_ms>2500', ['slow']],
    ['title_length>=0', ['a,b', 'slow']],
    ['title_length:empty', ['', 'formula', 'twin-1', 'twin-2', 'twin-3', 'gone', 'old', 'dead']],
    ['duplicates>0', ['twin-1', 'twin-2']],
    ['duplicates=1', ['twin-1', 'twin-2']],
    ['content_hash=same', ['twin-1', 'twin-2', 'twin-3']],
    ['issue=core-title-present', ['gone', 'slow']],
    ['issue=core-title-present,cwv-lcp', ['gone', 'slow']],
    ['fail=cwv-lcp', []],
    ['warn=cwv-lcp', ['slow']],
    ['not_measured=cwv-lcp', ['']],
    ['fails>0', ['gone', 'slow']],
    // A number no page has, and a check that never ran, match nothing
    ['tap_targets>=0', []],
    ['issue=core-nothing', []],
  ])('%s', (filter, expected) => {
    expect(filtered(filter)).toEqual(expected);
  });

  it('needs every filter to match, and searches URL and title whatever the case', () => {
    expect(filtered('title=Twin', 'in_sitemap=yes', 'indexability=indexable')).toEqual(['twin-1']);
    expect(names({ search: 'TWIN-2' })).toEqual(['twin-2']);
    expect(names({ search: 'ÇEŞİTLERİ' })).toEqual(['']);
  });

  it('says what is wrong with a filter, and what is possible', () => {
    const wrong = (filter: string) => {
      try {
        parsePageFilter(filter);
      } catch (error) {
        return error as Error & { hint?: string };
      }
      throw new Error(`${filter} was accepted`);
    };
    expect(wrong('titel~x').message).toContain('no field "titel"');
    expect(wrong('word<300').hint).toContain('word_count');
    expect(wrong('word_count~3').message).toContain('cannot be compared');
    expect(wrong('word_count<many').message).toContain('is a number');
    expect(wrong('word_count<').hint).toContain('word_count:empty');
    expect(wrong('indexability=index').hint).toContain('indexable, noindex');
    expect(wrong('in_sitemap=maybe').message).toContain('yes or no');
    expect(wrong('rubbish').hint).toContain('word_count<300');
    expect(() => listAuditPages(db, auditId, { sort: 'url; DROP TABLE audits' })).toThrow('no field');
    expect(() => listAuditPages(db, auditId, { view: 'nope' })).toThrow('no view');
  });

  it('is described in words', () => {
    const words = (filter: string) => describePageFilter(parsePageFilter(filter));
    expect(words('indexability!=indexable')).toBe('Indexability is not Indexable');
    expect(words('title:empty')).toBe('Title is missing');
    expect(words('status=4xx,5xx')).toBe('Status is 4xx or 5xx');
    expect(words('issue=core-x')).toBe('Fails or warns on core-x');
  });
});

describe('the list', () => {
  it('sorts by any field, pages without a value last either way', () => {
    const lcp = (sort: string) => names({ sort, columns: ['url'] });
    expect(lcp('word_count')[0]).toBe('formula');
    expect(lcp('-response_ms')[0]).toBe('slow');
    expect(lcp('response_ms').at(-1)).toBe('dead');
    expect(lcp('-response_ms').at(-1)).toBe('dead');
    expect(lcp('-title_length').slice(0, 2)).toEqual(['a,b', 'slow']);
  });

  it('can sort by every field and show them all at once', () => {
    const all = listAuditPages(db, auditId, { columns: PAGE_FIELDS.map(({ name }) => name), limit: 1 })!;
    expect(Object.keys(all.rows[0]!)).toEqual(PAGE_FIELDS.map(({ name }) => name));
    for (const { name } of PAGE_FIELDS) expect(listAuditPages(db, auditId, { sort: `-${name}` })!.rows, name).toHaveLength(PAGES.length);
  });

  it('is cut to a slice, and counts them all', () => {
    const slice = listAuditPages(db, auditId, { limit: 2, offset: 3, columns: ['title', 'in_sitemap', 'lcp_ms'] })!;
    expect(slice).toMatchObject({ total: 10, stored: true, notice: null, columns: ['title', 'in_sitemap', 'lcp_ms'] });
    expect(slice.rows).toEqual([
      { url: `${SITE}twin-1`, title: 'Twin', in_sitemap: true, lcp_ms: null },
      { url: `${SITE}twin-2`, title: 'Twin', in_sitemap: false, lcp_ms: null },
    ]);
  });

  it('has a count for every view that is what the view lists', () => {
    const overview = getPagesOverview(db, auditId)!;
    expect(overview.views.map(({ id }) => id)).toEqual(PAGE_VIEWS.map(({ id }) => id));
    for (const { id, count } of overview.views) expect(listAuditPages(db, auditId, { view: id })!.rows, id).toHaveLength(count);
    expect(Object.fromEntries(overview.views.map(({ id, count }) => [id, count]))).toMatchObject({
      all: 10, 'non-indexable': 4, errors: 1, 'no-answer': 1, redirects: 1, 'not-in-sitemap': 1, thin: 1, 'duplicate-content': 2, slow: 1, 'slow-lcp': 1,
    });
    expect(overview.rules.map(({ ruleId }) => ruleId)).toEqual(['core-title-present', 'core-h1-present', 'cwv-lcp']);
    expect(overview.fields).toEqual(expect.arrayContaining(['url', 'lcp_ms', 'title_length']));
    expect(overview.fields).not.toContain('tap_targets');
  });
});

describe('CSV', () => {
  const read = (query: PageQuery = {}, delimiter: ',' | ';' = ',') => {
    const text = [...pagesCsv(db, db.getAudit(auditId)!, query, delimiter)].join('');
    return { text, rows: parse(text, { bom: true, delimiter, record_delimiter: '\r\n' }) as string[][] };
  };

  it('comes back whole from a parser: commas, quotes, line breaks, Turkish letters', () => {
    const { text, rows } = read({ columns: ['url', 'title', 'word_count', 'in_sitemap', 'lcp_ms'] });
    expect(text.startsWith('\uFEFF')).toBe(true);
    expect(rows).toHaveLength(PAGES.length + 1);
    expect(rows[0]).toEqual(['URL', 'Title', 'Words', 'In sitemap', 'LCP (ms)']);
    expect(rows[1]).toEqual([SITE, 'Ana sayfa: İğne ve ÜRÜN çeşitleri', '400', 'yes', '']);
    expect(rows[2]!.slice(0, 2)).toEqual([`${SITE}a,b`, HOSTILE]);
    expect(rows.at(-1)).toEqual([`${SITE}slow`, '', '409', 'yes', '3120.457']);
  });

  it('has what a check saw on each page, when the pages are that check’s', () => {
    const query = { columns: ['url', 'finding'], filters: ['issue=cwv-lcp'] };
    expect(listAuditPages(db, auditId, query)!.rows).toEqual([{ url: `${SITE}slow`, finding: 'LCP is 3.12s' }]);
    expect(read(query).rows[1]).toEqual([`${SITE}slow`, 'LCP is 3.12s']);
    // With no check asked for there is nothing for it to say
    expect(listAuditPages(db, auditId, { columns: ['finding'], limit: 1 })!.rows[0]).toMatchObject({ finding: null });
  });

  it('has no cell a spreadsheet would run', () => {
    const { rows } = read({ filters: ['url~formula'], columns: ['title', 'h1', 'description'] });
    expect(rows[1]).toEqual(["'=cmd|' /C calc'!A0", "' +1", "'-2+3"]);
    for (const start of ['=', '+', '-', '@', '\t=', '\r', ' \n@', '＝', '＋', '－', '＠']) {
      expect(parse(csvRecord([`${start}1`]), { relax_quotes: true, record_delimiter: '\r\n' })[0][0]).toMatch(/^'/);
    }
    // A number is a number, below zero too
    expect(csvRecord([-5, 0.1, true, null, 'plain'])).toBe('-5,0.1,yes,,plain\r\n');
  });

  it('writes a decimal comma where the delimiter is a semicolon', () => {
    const { rows } = read({ filters: ['lcp_ms:set'], columns: ['lcp_ms', 'title'] }, ';');
    expect(rows[1]).toEqual(['3120,457', '']);
    expect(read({ filters: ['url~a,b'], columns: ['title'] }, ';').rows[1]).toEqual([HOSTILE]);
  });

  it('is the filtered, sorted view, all of it', () => {
    const query = { view: 'duplicate-content', columns: ['url', 'duplicates'] };
    expect(read(query).rows.slice(1).map(([url]) => url)).toEqual(listAuditPages(db, auditId, query)!.rows.map((row) => row.url));
  });

  it('fails rather than end early when the audit is deleted meanwhile', () => {
    const pieces = pagesCsv(db, db.getAudit(auditId)!);
    pieces.next();
    db.deleteAudit(auditId);
    expect(() => [...pieces]).toThrow('deleted');
  });
});

describe('the command and the API', () => {
  let server: Server;
  let base: string;
  beforeEach(async () => {
    ({ server } = createServer({ routes: createPageRoutes({ db: () => db }), token: 'token' }));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => new Promise((done) => server.close(done)));
  const get = (address: string) => fetch(`${base}${address}`, { headers: { 'X-SEOmator-Token': 'token', connection: 'close' } });

  async function cli(target: string | undefined, options: Partial<PagesOptions> = {}) {
    const out: string[] = [];
    const err: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((text) => void out.push(String(text)));
    vi.spyOn(console, 'error').mockImplementation((text) => void err.push(String(text)));
    const write = vi.spyOn(process.stdout, 'write').mockImplementation((text) => (out.push(String(text)), true));
    await runPages(target, { filter: [], format: 'json', delimiter: 'comma', ...options });
    write.mockRestore();
    return { out: out.join(''), err: err.join('\n') };
  }

  it('give the same rows for the same question', async () => {
    const questions: Array<[Partial<PagesOptions>, string]> = [
      [{}, 'limit=1000'],
      [{ filter: ['title~twin', 'word_count>=403'], sort: '-word_count' }, 'filter=title~twin&filter=word_count%3E%3D403&sort=-word_count&limit=1000'],
      [{ view: 'non-indexable', columns: 'url,indexability,lcp_ms', limit: 2, offset: 1 }, 'view=non-indexable&columns=url,indexability,lcp_ms&limit=2&offset=1'],
      [{ search: 'ürün' }, `search=${encodeURIComponent('ürün')}&limit=1000`],
    ];
    for (const [options, address] of questions) {
      const answer = (await (await get(`/api/audits/${auditId}/pages?${address}`)).json()) as { rows: unknown[] };
      expect(answer.rows.length).toBeGreaterThan(0);
      expect(JSON.parse((await cli('shop.test', options)).out)).toEqual(answer);
      expect(JSON.parse((await cli(auditId, options)).out)).toEqual(answer);
    }
  });

  it('keep what advisory checks found apart from the counts that make the score, everywhere', async () => {
    db.getDb().prepare("UPDATE audit_rules SET advisory = 1 WHERE rule_id IN ('core-h1-present', 'cwv-lcp')").run();
    const counted = { gone: [1, 0, 0, 1, 1, 1], slow: [1, 0, 0, 1, 1, 1], '': [0, 0, 0, 0, 0, 0] };
    const names = ['scored_fails', 'advisory_fails', 'scored_warnings', 'advisory_warnings', 'fails', 'warnings'];
    const answer = (await (await get(`/api/audits/${auditId}/pages?limit=1000`)).json()) as { rows: Array<Record<string, unknown>> };
    const sheet = parse((await cli(auditId, { format: 'csv' })).out, { bom: true, columns: true }) as Array<Record<string, string>>;
    const labels = ['Scored fails', 'Advisory fails', 'Scored warnings', 'Advisory warnings', 'Fails', 'Warnings'];
    // Scripts read these files: the older headings keep their place and their meaning, and what is new comes after
    const heads = 'URL,Status,Indexability,Title,Words,Depth,Inlinks,In sitemap,Fails,Warnings,Response time (ms)';
    const added = 'Scored fails,Advisory fails,Scored warnings,Advisory warnings';
    const first = async (options: Parameters<typeof cli>[1]) => (await cli(auditId, { format: 'csv', ...options })).out.replace('\uFEFF', '').split('\r\n')[0];
    expect(await first({})).toBe(`${heads},${added}`);
    expect(await first({ view: 'slow-lcp' })).toBe(`${heads},LCP (ms),${added}`);
    expect(await first({ columns: 'url,fails,warnings,scored_fails' })).toBe('URL,Fails,Warnings,Scored fails');
    for (const [url, expected] of Object.entries(counted)) {
      expect(names.map((name) => answer.rows.find((row) => row.url === SITE + url)![name]), url).toEqual(expected);
      expect(labels.map((label) => Number(sheet.find((row) => row.URL === SITE + url)![label])), url).toEqual(expected);
    }
    // The table of a terminal has them in one column
    const line = (text: string, url: string) => text.split('\n').find((one) => one.includes(`${url} `))!;
    const printed = (await cli(auditId, { format: 'table' })).out;
    expect(line(printed, 'shop.test/gone')).toMatch(/ 1 .* 0 \+1 advisory /);
    expect(printed).not.toContain('Advisory');

    // A filter opens as many rows as it counts; the older names mean what they did
    expect([filtered('scored_warnings>0'), filtered('advisory_warnings>0'), filtered('warnings>0')]).toEqual([[], ['gone', 'slow'], ['gone', 'slow']]);
    db.getDb().prepare("UPDATE audit_rules SET advisory = rule_id = 'core-title-present'").run();
    expect([filtered('scored_fails>0'), filtered('fails>0'), ...['scored-failing', 'failing'].flatMap((view) => [listAuditPages(db, auditId, { view, columns: ['url'] })!.rows.length, getPagesOverview(db, auditId)!.views.find(({ id }) => id === view)!.count])]).toEqual([[], ['gone', 'slow'], 0, 0, 2, 2]);
    expect(listAuditPages(db, auditId, { sort: '-scored_warnings', columns: ['url'], limit: 2 })!.rows.map(({ url }) => url)).toEqual([`${SITE}gone`, `${SITE}slow`]);
  });

  it('give the same CSV, byte for byte', async () => {
    const response = await get(`/api/audits/${auditId}/pages.csv?filter=status%3D200&sort=title&delimiter=semicolon`);
    expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('content-disposition')).toBe(`attachment; filename="shop.test-pages-${auditId}.csv"`);
    const tabs = await get(`/api/audits/${auditId}/pages.csv?delimiter=tab`);
    expect(tabs.headers.get('content-disposition')).toContain('.tsv"');
    await tabs.arrayBuffer();
    const body = Buffer.from(await response.arrayBuffer()).toString('utf8');
    expect((await cli(auditId, { format: 'csv', filter: ['status=200'], sort: 'title', delimiter: 'semicolon' })).out).toBe(body);
    const file = path.join(path.dirname(db.path), 'pages.csv');
    await cli(auditId, { format: 'csv', filter: ['status=200'], sort: 'title', delimiter: 'semicolon', output: file });
    expect(fs.readFileSync(file, 'utf8')).toBe(body);
  });

  it('prints a table a terminal can show', async () => {
    const { out } = await cli('https://shop.test/x', { format: 'table', view: 'redirects' });
    expect(out).toContain('Redirects to');
    expect(out).toContain('https://shop.test/new');
    expect(out).toContain('1 page');
    expect((await cli(auditId, { format: 'table' })).out).toContain('Views (--view): non-indexable 4');
    expect((await cli(undefined, { listFields: true, format: 'table' })).out).toContain('word_count');
  });

  it('say that links lead to other addresses that redirect, how many, and what lists them', async () => {
    const site = 'https://linked.test/';
    const link = (url: string): PageLink => ({ url, internal: true, type: 'link', anchor: 'x', nofollow: false, sponsored: false, ugc: false, navigation: false });
    const target = (url: string, page: number | null, redirectsTo: string | null, internal = true) => ({ url, internal, page, check: 'ok' as const, status: 200, reason: null, redirectsTo });
    const at = (position: number, url: string, facts: Partial<PageRecord> = {}) => ({ ...record(position, '', facts), url });
    const save = (targets: ReturnType<typeof target>[]) =>
      saveAuditToDatabase(makeAuditResult(site, { core: { 'core-title-present': [{ pageUrl: site, status: 'pass' }] } }), {
        db,
        pages: [at(0, site), at(1, `${site}old`, { state: 'redirect', firstStatus: 301, redirects: 1, redirectTarget: site, finalUrl: site })],
        links: { pages: new Map([[0, targets.map(({ url, internal }) => ({ ...link(url), internal }))]]), targets },
      }).auditId;
    const listed = target(`${site}old`, 1, site);
    const id = save([listed, target(`${site}older`, null, site), target(`${site}oldest`, null, site), target(`${site}fine`, null, null), target('https://other.test/', null, 'https://other.test/en', false)]);

    const command = `seomator links ${id} --all --list targets --check redirect --scope internal`;
    expect(JSON.parse((await cli(id, { view: 'redirects' })).out)).toMatchObject({ total: 1, linkedRedirects: { total: 3, notListed: 2, command } });
    expect(listAllLinks(db, id, { list: 'targets', check: 'redirect', scope: 'internal' })!.total).toBe(3);
    const said = `lead to 2 internal addresses that redirect and are not in this list. All 3 linked ones: ${command}`;
    expect((await cli(id, { view: 'redirects', format: 'table' })).out).toContain(said);
    expect((await cli(id, { filter: ['redirects>0'], format: 'csv' })).err).toContain(said);
    // Not a question about redirects
    for (const query of [{}, { filters: ['redirects=0'] }, { view: 'errors' }]) expect(listAuditPages(db, id, query)).not.toHaveProperty('linkedRedirects');
    // The list has them all, or the audit has no links
    expect(listAuditPages(db, save([listed]), { view: 'redirects' })).not.toHaveProperty('linkedRedirects');
    expect(listAuditPages(db, auditId, { view: 'redirects' })).not.toHaveProperty('linkedRedirects');
  });

  it('refuse what cannot be answered, in the same words', async () => {
    const answer = (await (await get(`/api/audits/${auditId}/pages?filter=word%3C3`)).json()) as { error: { message: string; hint: string } };
    expect(answer).toMatchObject({ error: { code: 'invalid-option', message: 'There is no field "word".', hint: expect.stringContaining('word_count') } });
    const said = await cli(auditId, { filter: ['word<3'] });
    expect(JSON.parse(`${said.out}${said.err}`)).toMatchObject({ code: 'invalid-option', message: answer.error.message, hint: answer.error.hint });
    expect(process.exitCode).toBe(2);
    expect((await get(`/api/audits/${auditId}/pages.csv?filter=x`)).status).toBe(400);
    expect((await get(`/api/audits/${auditId}/pages.csv?delimiter=pipe`)).status).toBe(400);
    expect((await get(`/api/audits/${auditId}/pages?limit=5000`)).status).toBe(400);
    expect((await get('/api/audits/2020-01-01-aaaaaa/pages')).status).toBe(404);
    expect((await get(`/api/audits/${auditId}/page?url=${SITE}none`)).status).toBe(404);
    const missing = await cli('nowhere.test');
    expect(`${missing.out}${missing.err}`).toContain('No stored audit or site');
  });

  it('answer with one page in full', async () => {
    expect(await (await get(`/api/audits/${auditId}/page?url=${encodeURIComponent(`${SITE}slow`)}`)).json()).toEqual(JSON.parse(JSON.stringify(getPageDetail(db, auditId, `${SITE}slow`))));
  });
});

describe('one page', () => {
  it('has its facts, its numbers with the limit they are held to, and its issues', () => {
    const page = getPageDetail(db, auditId, `${SITE}slow`)!;
    expect(page).toMatchObject({ notice: null, page: { url: `${SITE}slow`, responseMs: 2400 }, robots: { state: 'not-stored' }, html: { source: false, rendered: false } });
    expect(page.numbers.find(({ name }) => name === 'lcp_ms')).toMatchObject({ value: 3120.4567, limit: { ruleId: 'cwv-lcp', max: 2500, fail: 4000 }, past: 'warn' });
    // Past its limit too, but that check did not run here, so nothing judged it
    expect(page.numbers.find(({ name }) => name === 'response_ms')).toMatchObject({ value: 2400, past: null });
    expect(page.issues.map(({ ruleId, status }) => [ruleId, status])).toEqual([['core-title-present', 'fail'], ['cwv-lcp', 'warn']]);
    expect(page.ruleMetadata['cwv-lcp']!.fix).toBeTruthy();
    // core-h1-present passed on one page and does not say which; storage names the first, which is this one
    expect(page.passed).toEqual({ count: 1, unknown: 0 });
    expect(getPageDetail(db, auditId, `${SITE}twin-1`)!.passed).toEqual({ count: 1, unknown: 1 });
  });

  it('is found with or without its last slash, and is null when the audit never asked for it', () => {
    expect(getPageDetail(db, auditId, `${SITE}slow/`)!.url).toBe(`${SITE}slow`);
    expect(getPageDetail(db, auditId, `${SITE}none`)).toBeNull();
    expect(getPageDetail(db, '2020-01-01-aaaaaa', SITE)).toBeNull();
  });

  it('has a row per audit in its history, and says why one is empty', () => {
    db.getDb().prepare("UPDATE audits SET started_at = '2026-01-01T00:00:00Z'").run();
    const other = saveAuditToDatabase(makeAuditResult(SITE, RULES), { db, pages: [record(0, 'slow', { title: 'Was titled', responseMs: 90 })] }).auditId;
    const none = saveAuditToDatabase(makeAuditResult(SITE, { core: {} }), { db }).auditId;
    db.getDb().prepare("UPDATE audits SET started_at = '2025-01-01T00:00:00Z' WHERE audit_id = ?").run(none);
    const { history } = getPageDetail(db, auditId, `${SITE}slow`)!;
    expect(history.map((row) => [row.auditId, row.page?.title ?? null, row.why])).toEqual([
      [other, 'Was titled', null],
      [auditId, '', null],
      [none, null, 'This audit kept no list of pages'],
    ]);
    expect(getPageDetail(db, auditId, `${SITE}dead`)!.history[0]!.why).toBe('Not crawled in this audit');
  });
});

describe('an audit stored by 8.1.0', () => {
  it('says that it kept no pages, and still shows what its checks found on one', async () => {
    const file = path.join(path.dirname(db.path), 'old.db');
    fs.writeFileSync(file, zlib.gunzipSync(fs.readFileSync(new URL('../storage/audits-db/fixtures/audits-8.1.0.db.gz', import.meta.url))));
    const old = AuditsDatabase.open(file);
    try {
      const [audit] = old.listAudits({ limit: 1 });
      const list = listAuditPages(old, audit!.auditId)!;
      expect(list).toMatchObject({ stored: false, total: 0, rows: [] });
      expect(list.notice).toContain('has no list of pages');
      expect(getPagesOverview(old, audit!.auditId)).toMatchObject({ stored: false, total: 0 });
      const url = old.getDb().prepare("SELECT page_url FROM audit_results WHERE status <> 'pass' LIMIT 1").pluck().get() as string;
      const owner = old.getDb().prepare('SELECT a.audit_id FROM audit_results r JOIN audits a ON a.id = r.audit_id WHERE r.page_url = ? LIMIT 1').pluck().get(url) as string;
      const page = getPageDetail(old, owner, url)!;
      expect(page).toMatchObject({ url, page: null, numbers: [], robots: { state: 'not-stored' }, html: { source: false } });
      expect(page.notice).toContain('Only the results of the checks are stored');
      expect(page.issues.length).toBeGreaterThan(0);
      expect(page.issues.every(({ status }) => status !== 'pass')).toBe(true);
      expect(page.passed!.count).toBeGreaterThan(0);
    } finally {
      old.close();
    }
  });
});

describe('the types of structured data', () => {
  const query: PageQuery = { filters: ['schema_types~Product'], columns: ['url', 'schema_types'] };
  it('finds the pages that have one', () => {
    const pages = [record(0, '', { schemaTypes: '' }), record(1, 'mug', { schemaTypes: 'Product, Offer' })];
    ({ auditId } = saveAuditToDatabase(makeAuditResult(SITE, RULES), { db, pages }));
    expect(listAuditPages(db, auditId, query)).toMatchObject({ notice: null, total: 1, rows: [{ url: `${SITE}mug`, schema_types: 'Product, Offer' }] });
  });

  it('says when the audit did not keep them, which is not a site without any', () => {
    expect(listAuditPages(db, auditId, query)).toMatchObject({ total: 0, notice: expect.stringContaining('without the types') });
    expect(listAuditPages(db, auditId, {})!.notice).toBeNull();
  });
});

describe('what pages say of themselves', () => {
  // The fixture's checks name pages without a record too: nothing is stored of those
  const urls = (filter: string) => listAuditPages(db, auditId, { filters: [filter, 'compression:set'] })!.rows.map(({ url }) => String(url).slice(SITE.length));
  it('is a filter each', () => {
    const pages = [
      record(0, '', { noindex: false, nofollow: false, hreflangCodes: '', modifiedOn: '', compression: 'none' }),
      record(1, 'mug', { noindex: true, nofollow: true, hreflangCodes: 'en-gb, x-default', modifiedOn: '2020-02-29', compression: 'br' }),
      record(2, 'cup', { noindex: false, nofollow: true, hreflangCodes: 'de, en', modifiedOn: '2021-01-01', compression: 'gzip' }),
    ];
    ({ auditId } = saveAuditToDatabase(makeAuditResult(SITE, RULES), { db, pages }));
    expect(urls('robots=noindex-nofollow')).toEqual(['mug']);
    expect(urls('robots=index-follow')).toEqual(['']);
    expect(urls('compression!=none')).toEqual(['mug', 'cup']);
    // One of the codes, whole and in any case
    expect(urls('hreflang=EN')).toEqual(['cup']);
    expect(urls('hreflang!=en')).toEqual(['', 'mug']);
    expect(urls('hreflang~en')).toEqual(['mug', 'cup']);
    expect(urls('hreflang:empty')).toEqual(['']);
    expect(urls('modified_on~2020')).toEqual(['mug']);
    expect(urls('modified_days>0')).toEqual(['mug', 'cup']);
    expect(urls('modified_days:empty')).toEqual(['']);
  });

  it('says when the audit did not keep it, and only when it was asked for', () => {
    for (const filter of ['robots=index-follow', 'compression=br', 'hreflang:empty', 'modified_days>90']) expect(listAuditPages(db, auditId, { filters: [filter] })!.notice, filter).toContain('This audit was stored without');
    expect(listAuditPages(db, auditId, { sort: '-modified_on' })!.notice).toContain('the dates its pages give');
    expect(listAuditPages(db, auditId, { filters: ['title~robots'] })!.notice).toBeNull();
  });
});
