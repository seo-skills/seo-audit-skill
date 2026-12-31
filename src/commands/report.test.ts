/**
 * `seomator report` for one stored audit: the documents the dashboard exports,
 * by audit id or by site.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import '../rules/loader.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { AuditWriter } from '../storage/audit-writer.js';
import { makeAuditResult, saveLinkedAudit, simpleSpec, tempDatabase } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { createReadRoutes } from '../dashboard/api.js';
import { createServer } from '../dashboard/server.js';
import type { ReportOptions } from './report.js';

const shared = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock('../storage/index.js', async (original) => ({
  ...(await original<typeof import('../storage/index.js')>()),
  getAuditsDatabase: () => shared.db,
  closeAuditsDatabase: () => {},
}));
const { runReport } = await import('./report.js');

let db: AuditsDatabase;
let file: string;
let cleanup: () => void;
let older: string;
let latest: string;

beforeAll(() => {
  ({ db, file, cleanup } = tempDatabase());
  shared.db = db;
  older = saveLinkedAudit(db, 'https://shop.test/');
  latest = saveLinkedAudit(db, 'https://shop.test/');
});
afterAll(() => cleanup());
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = 0;
});

async function report(query: string | undefined, options: Partial<ReportOptions> = {}): Promise<{ out: string; err: string; code: number }> {
  const out: string[] = [];
  const err: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((...line) => void out.push(`${line.join(' ')}\n`));
  const error = vi.spyOn(console, 'error').mockImplementation((...line) => void err.push(`${line.join(' ')}\n`));
  process.exitCode = undefined;
  await runReport(query, { list: false, format: 'table', ...options });
  const code = Number(process.exitCode ?? 0);
  log.mockRestore();
  error.mockRestore();
  return { out: out.join(''), err: err.join(''), code };
}

const withoutNonce = (text: string) => text.replace(/[0-9a-f]{32}/g, 'NONCE');

describe('seomator report <audit>', () => {
  it.each(['llm', 'markdown', 'html'] as const)('prints the %s document the dashboard exports', async (format) => {
    const { server } = createServer({ token: 'secret', routes: createReadRoutes({ db: () => db } as never) });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/audits/${latest}/export?format=${format}`, { headers: { 'X-SEOmator-Token': 'secret' } });
      expect(response.status).toBe(200);
      const { out, code } = await report(latest, { format });
      expect(code).toBe(0);
      expect(withoutNonce(out)).toBe(`${withoutNonce(await response.text())}\n`);
    } finally {
      server.close();
    }
  });

  it('finds the latest audit of a site, and says which', async () => {
    for (const name of ['shop.test', 'https://shop.test/a']) {
      const { out, err } = await report(name, { format: 'json' });
      expect(JSON.parse(out).audit.auditId).toBe(latest);
      expect(err).toContain(`Audit ${latest} of shop.test`);
    }
    expect(JSON.parse((await report(older, { format: 'json' })).out).audit.auditId).toBe(older);
  });

  it('takes the last finished audit of a site, not one that was cut short', async () => {
    const writer = AuditWriter.begin('https://cut.test/', { db });
    const whole = saveAuditToDatabase(makeAuditResult('https://cut.test/', simpleSpec('https://cut.test/')), { db }).auditId;
    writer.interrupt(true);
    expect(JSON.parse((await report('cut.test', { format: 'json' })).out).audit.auditId).toBe(whole);
  });

  it('writes to a file', async () => {
    const target = path.join(path.dirname(file), 'report.md');
    const { out, err } = await report(latest, { format: 'markdown', output: target });
    expect({ out, err }).toEqual({ out: '', err: `Wrote ${target}\n` });
    expect(fs.readFileSync(target, 'utf-8')).toBe((await report(latest, { format: 'markdown' })).out);
    const json = path.join(path.dirname(file), 'report.json');
    await report(latest, { format: 'json', output: json });
    expect(JSON.parse(fs.readFileSync(json, 'utf-8')).audit.auditId).toBe(latest);
  });

  it('refuses a document of no audit, in the shape asked for', async () => {
    for (const options of [{ list: true, format: 'llm' }, { format: 'markdown' }, { list: true, format: 'json', output: 'x.json' }] as Array<Partial<ReportOptions>>) {
      const { code, err, out } = await report(undefined, options);
      expect(code).toBe(2);
      expect(err + out).toContain('needs one audit');
    }
    const table = await report(latest, { output: 'x.txt' });
    expect(table).toMatchObject({ code: 2, err: expect.stringContaining('-o needs a document') });
    const missing = await report('nowhere.test', { format: 'llm' });
    expect(missing.code).toBe(2);
    expect(missing.out).toMatch(/^<seo-audit [^>]*ok="false"[\s\S]*<error code="audit-not-found">/);
  });
});
