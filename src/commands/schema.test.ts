import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeAuditsDatabase, getAuditsDatabase } from '../storage/index.js';
import { HtmlRecorder } from '../storage/html-recorder.js';
import { saveLinkedAudit } from '../storage/audits-db/test-fixtures.js';
import { runSchema, type SchemaOptions } from './schema.js';

const PAGE = 'https://shop.test/';
const HTML = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","Name":"Mug","image":"a.png","offers":{"@type":"Offer","price":"1.234,50","priceCurrency":"EUR"}}</script>`;

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'seomator-schema-'));
  vi.stubEnv('SEOMATOR_HOME', home);
});
afterEach(() => {
  closeAuditsDatabase();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(home, { recursive: true, force: true });
  process.exitCode = undefined;
});

function store(html: string | null): void {
  const db = getAuditsDatabase();
  const auditId = saveLinkedAudit(db, PAGE);
  if (html === null) return;
  const recorder = HtmlRecorder.begin(db.html, { save: true, rendered: false, crawlsPerSite: 5, maxBytes: 1024 ** 3 }, { auditId, url: PAGE, crawl: true })!;
  recorder.add(PAGE, () => ({ source: html }));
  recorder.finish();
}

async function run(options: Partial<SchemaOptions> = {}, target = PAGE): Promise<string> {
  const out: string[] = [];
  const keep = (text: unknown) => (out.push(String(text)), true);
  vi.spyOn(process.stdout, 'write').mockImplementation(keep as never);
  vi.spyOn(console, 'log').mockImplementation(keep as never);
  vi.spyOn(console, 'error').mockImplementation(keep as never);
  await runSchema(target, { format: 'table', delimiter: 'comma', ...options });
  return out.join('').replace(/\u001b\[[\d;]*m/g, '');
}

describe('seomator schema', () => {
  it('shows the tree with each issue under its field', async () => {
    store(HTML);
    const lines = (await run()).split('\n');
    expect(lines).toContain('1 item · 3 issues (Schema.org 2, Google 1)');
    expect(lines[lines.indexOf('  Name: Mug') + 1]).toMatch(/^ {4}error: schema.org has no property "Name". It has name · Schema.org https:/);
    expect(lines[lines.indexOf('  name: missing') + 1]).toMatch(/Google requires it for the "Product snippet" result/);
    expect(lines).toContain('    price: 1.234,50');
    expect(lines.at(-2)).toMatch(/schema.org 30\.\d+ \(CC BY-SA 3.0/);
  });

  it('gives the same counts as JSON, and a row for each issue as CSV', async () => {
    store(HTML);
    const page = JSON.parse(await run({ format: 'json' }));
    expect(page).toMatchObject({ stored: true, total: 1, counts: { 'schema.org': 2, google: 1, unread: 0 } });
    const csv = (await run({ format: 'csv' })).trim().split('\r\n');
    expect(csv).toHaveLength(1 + 3);
    expect(csv.some((row) => row.startsWith('Product > offers > Offer,json-ld,Offer,price,warning,schema.org,'))).toBe(true);
  });

  it('keeps to one source when asked', async () => {
    store(HTML);
    expect(JSON.parse(await run({ format: 'json', source: 'google' })).counts).toEqual({ 'schema.org': 0, google: 1, unread: 0 });
    const issues = await run({ issues: true, source: 'google' });
    expect(issues).toContain('Product · name');
    expect(issues).not.toContain('Offer');
  });

  it('says when the HTML was not kept, which is not a page without data', async () => {
    store(null);
    expect(await run()).toMatch(/HTML/);
    expect(process.exitCode).toBe(2);
    store('<p>Nothing</p>');
    expect(await run()).toContain('The page has no structured data.');
  });

  it('says when no audit has the page', async () => {
    expect(JSON.parse(await run({ format: 'json' }, 'https://other.test/'))).toMatchObject({ error: true, code: 'audit-not-found' });
  });
});
