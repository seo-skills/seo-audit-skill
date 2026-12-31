/** `seomator files` and the API answer the same, and the CSV has every file */
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bytesText } from '../shared/bytes.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { MAX_COUNTED_BYTES, OUT_OF_BUDGET } from '../site/file-words.js';
import { filesOf, makeAuditResult, saveFilesAudit, simpleSpec, tempDatabase } from '../storage/audits-db/test-fixtures.js';
import { createServer } from './server.js';
import { createSiteViewRoutes } from './site-views-api.js';

const { db, cleanup } = tempDatabase();
vi.mock('../storage/index.js', async (original) => ({ ...(await original<typeof import('../storage/index.js')>()), getAuditsDatabase: () => db, closeAuditsDatabase: () => {} }));
const { runFiles } = await import('../commands/site-views.js');

const SITE = 'https://shop.test/';
const auditId = saveFilesAudit(db, SITE);
const without = saveAuditToDatabase(makeAuditResult('https://old.test/', simpleSpec('https://old.test/')), { db }).auditId;
let server: Server;
let base: string;
beforeAll(async () => {
  ({ server } = createServer({ routes: createSiteViewRoutes({ db: () => db }), token: 'token' }));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((done) => server.close(done));
  cleanup();
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

const get = (address: string) => fetch(`${base}/api/audits/${address}`, { headers: { 'X-SEOmator-Token': 'token', connection: 'close' } });
async function files(options: Partial<Parameters<typeof runFiles>[1]> = {}, target = auditId) {
  const [out, err]: [string[], string[]] = [[], []];
  vi.spyOn(console, 'log').mockImplementation((text = '') => void out.push(`${text}\n`));
  vi.spyOn(console, 'error').mockImplementation((text) => void err.push(`${text}\n`));
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => (out.push(String(text)), true));
  await runFiles(target, { format: 'table', delimiter: 'comma', ...options });
  vi.restoreAllMocks();
  return { out: out.join('').replace(/\u001b\[\d+m/g, ''), err: err.join('') };
}

it('the command and the API give one answer', async () => {
  expect(JSON.parse((await files({ format: 'json' })).out)).toEqual(await (await get(`${auditId}/files`)).json());
  const narrowed = { kind: 'script', check: 'ok', scope: 'own', search: 'app', status: '2xx', bytes: '1-', pages: '4-4', host: 'shop.test', sort: '-bytes', limit: 5, uses: 1 };
  const answer = JSON.parse((await files({ format: 'json', fileFormat: 'js', ...narrowed })).out);
  expect(answer).toEqual(await (await get(`${auditId}/files?${new URLSearchParams({ ...narrowed, limit: '5', uses: '1', format: 'js' })}`)).json());
  expect(answer).toMatchObject({ total: 1, rows: [{ url: `${SITE}app.js`, usedOn: { length: 1 } }] });
});

it('the table says what there is, and where the list goes on', async () => {
  const { out } = await files({ limit: 3 });
  expect(out).toContain('7 files: 3 images, 3 scripts, 1 stylesheet, 1 broken, 1 redirected, 1 asked without an answer, 1 not asked');
  expect(out).toContain('No browser loaded the pages');
  expect(out).toMatch(/app\.js\s+│ script │ 200 ok\s+│\s+293 KB\s+│\s+4 │/);
  expect(out).toContain(`→ ${SITE}site.v2.css`);
  expect(out).toContain('1–3 of 7 files');
  // One file has all its pages under it
  const one = (await files({ file: `${SITE}app.js` })).out;
  expect(['', 'a', 'b', 'c'].every((path) => one.includes(`on ${SITE}${path}`))).toBe(true);
  expect((await files({ search: 'nothing' })).out).toContain('No file matches.');
});

it('the CSV has every file, whatever slice was asked for', async () => {
  const response = await get(`${auditId}/files.csv?limit=1&offset=3&sort=url`);
  expect(response.headers.get('content-disposition')).toContain(`shop.test-files-${auditId}.csv`);
  const lines = (await response.text()).trim().split('\r\n');
  expect(lines).toHaveLength(8);
  expect(lines[0]).toBe('URL,Kind,Format,Own site,Check,Status,Size (bytes),Sent (bytes),Redirect status,Redirects,Redirects to,Reason,Pages,First page,Size is a minimum,Named in');
  expect(lines.find((line) => line.includes('site.css'))).toBe(`${SITE}site.css,style,css,yes,ok,200,20000,20000,301,1,${SITE}site.v2.css,,3,${SITE},no,link`);
  // An unknown size is an empty cell, not a 0
  expect(lines.find((line) => line.includes('gone.png'))).toBe(`${SITE}gone.png,image,png,yes,broken,404,,,,0,,HTTP 404,2,${SITE},no,poster`);
  const dir = mkdtempSync(join(tmpdir(), 'seomator-files-'));
  await files({ format: 'csv', sort: 'url', output: join(dir, 'f.csv') });
  expect(readFileSync(join(dir, 'f.csv'), 'utf8').trim().split('\r\n').slice(1)).toEqual(lines.slice(1));
  rmSync(dir, { recursive: true });
});

it('says what is wrong, and that an older audit has no list', async () => {
  for (const query of ['kind=font', 'check=fine', 'scope=x', 'sort=size', 'bytes=9-1', 'pages=many', 'status=9xx', 'uses=-1']) expect((await get(`${auditId}/files?${query}`)).status, query).toBe(400);
  // A filter that does not exist would otherwise answer with every file
  for (const list of ['files', 'files.csv']) expect((await get(`${auditId}/${list}?foo=1`)).status, list).toBe(400);
  expect((await get('2020-01-01-aaaaaa/files')).status).toBe(404);
  expect((await files({ kind: 'font' })).err).toContain('"font" is not a kind.');
  expect(await (await get(`${without}/files`)).json()).toMatchObject({ stored: false, total: 0, notice: expect.stringContaining('not stored') });
  const { out, err } = await files({}, without);
  expect([out, process.exitCode]).toEqual(['', 2]);
  expect(err).toContain('File list not stored for this audit');
});

it('writes a size as the checks do, 1,024 bytes a KB', () => {
  expect([0, 1023, 1024, 47_600, 300_000, 1_048_570, 2_097_152, 262_144_000].map(bytesText)).toEqual(['0 B', '1,023 B', '1 KB', '46.5 KB', '293 KB', '1 MB', '2 MB', '250 MB']);
});

it('a size read only in part, and files past the limit, are said to be so', async () => {
  const all = filesOf(SITE);
  const id = saveFilesAudit(db, SITE, {
    ...all,
    files: all.files.map((file) =>
      file.url.endsWith('big.jpg') ? { ...file, bytes: MAX_COUNTED_BYTES, bytesAtLeast: true as const } : file.url.endsWith('app.js') ? { ...file, check: 'not-checked' as const, status: null, bytes: null, reason: OUT_OF_BUDGET } : file
    ),
  });
  const { out } = await files({}, id);
  expect(out).toContain('at least 10 MB');
  expect(out).toContain('1 file was not asked for, being past the limit of the file checks: raise max_seconds');
  expect(out).toContain('a video poster');
  expect(await (await get(`${id}/files.csv`)).text()).toMatch(/big\.jpg,.*,10485760,.*,yes,img/);
});
