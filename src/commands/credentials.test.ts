/**
 * `user:password@` in a URL is needed to fetch, never to show or store. An
 * entry URL that carries one is refused without repeating it, and a crawl
 * whose pages link to such URLs leaves the credential in no output: not the
 * database, the JSON report, the console or the MCP reply.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { runAudit, type AuditOptions } from './audit.js';
import { runCrawl } from './crawl.js';
import { createMcpServer } from '../mcp/server.js';
import { normalizeRunArgs, DEFAULT_CAPABILITIES } from '../dashboard/audit-session.js';
import { Auditor } from '../audit/auditor.js';
import { AuditError } from '../shared/errors.js';
import '../rules/loader.js';

const SECRET = 'hunter2secret';

/**
 * Passwords a text scan cannot see the end of: each breaks a URL in prose at
 * its special character, so only the part before it would be removed. The
 * tail, `Kx9w`, must never appear. A URL parser drops the tab.
 */
const AWKWARD_PASSWORDS = ['Zq Kx9w', 'Zq\tKx9w', 'Zq"Kx9w', 'Zq<Kx9w', 'Zq>Kx9w', `${SECRET}Kx9w`];

let server: http.Server;
let host: string;
let home: string;
/** Requests the fixture answered, robots.txt included */
let requests = 0;

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-credentials-'));
  process.env['SEOMATOR_HOME'] = home;
  server = http.createServer((req, res) => {
    requests++;
    if (req.url === '/robots.txt') return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(
      `<!doctype html><html lang="en"><head><title>Credential fixture page</title></head><body><h1>x</h1>` +
        `<p>${'Words on the page. '.repeat(30)}</p>` +
        `<a href="http://admin:${SECRET}@${host}/private?tab=1">staging</a> <a href="/public">public</a></body></html>`
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  rmSync(home, { recursive: true, force: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

function config(lines: string[] = []): string {
  const path = join(home, `seomator-${Math.random().toString(36).slice(2)}.toml`);
  writeFileSync(path, ['[external_links]', 'enabled = false', ...lines, ''].join('\n'));
  return path;
}

async function cli(url: string, extra: Partial<AuditOptions>) {
  const out: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...args) => void out.push(args.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args) => void out.push(args.join(' ')));
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => (out.push(String(chunk)), true));
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => (out.push(String(chunk)), true));
  await runAudit(url, {
    json: false,
    crawl: false,
    maxPages: 1,
    concurrency: 1,
    timeout: 5000,
    verbose: false,
    refresh: false,
    resume: false,
    save: false,
    format: 'json',
    ...extra,
  });
  const exitCode = process.exitCode;
  vi.restoreAllMocks();
  return { output: out.join('\n'), exitCode };
}

/** Every byte under SEOMATOR_HOME, the databases included */
function stored(): string {
  const parts: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else parts.push(readFileSync(path).toString('latin1'));
    }
  };
  walk(home);
  return parts.join('\n');
}

describe('credentials in URLs', () => {
  it('refuses an entry URL that carries them before any request, without repeating them', async () => {
    const saveOff = config(['[output]', 'save = false']);
    for (const password of AWKWARD_PASSWORDS) {
      for (const crawl of [false, true]) {
        for (const format of ['json', 'console', 'llm'] as const) {
          requests = 0;
          const { output, exitCode } = await cli(`http://admin:${password}@${host}/`, { crawl, format, config: saveOff });
          const where = `${JSON.stringify(password)} crawl=${crawl} ${format}`;
          expect(exitCode, where).toBe(2);
          expect(requests, where).toBe(0);
          expect(output, where).not.toContain('Kx9w');
          expect(output, where).toContain(format === 'console' ? 'user name or password' : 'credentials-in-url');
          if (format === 'json') {
            expect(JSON.parse(output.slice(output.indexOf('{')))).toMatchObject({ error: true, code: 'credentials-in-url' });
          }
        }
      }
    }
  }, 60000);

  it('refuses them in seomator crawl, the dashboard and the library too', async () => {
    for (const password of AWKWARD_PASSWORDS) {
      const url = `http://admin:${password}@${host}/`;
      requests = 0;
      const out: string[] = [];
      vi.spyOn(console, 'log').mockImplementation((...args) => void out.push(args.join(' ')));
      vi.spyOn(console, 'error').mockImplementation((...args) => void out.push(args.join(' ')));
      vi.spyOn(process, 'exit').mockImplementation(((code: number) => {
        throw new Error(`exit ${code}`);
      }) as never);
      await expect(runCrawl(url, { refresh: false, resume: false, verbose: false, output: home })).rejects.toThrow('exit 2');
      vi.restoreAllMocks();
      expect(out.join('\n')).not.toContain('Kx9w');
      expect(requests).toBe(0);

      let thrown: unknown;
      try {
        normalizeRunArgs({ url }, DEFAULT_CAPABILITIES);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(AuditError);
      expect(thrown).toMatchObject({ code: 'credentials-in-url' });
      expect(String((thrown as Error).message)).not.toContain('Kx9w');

      const auditor = new Auditor({ measureCwv: false, externalLinks: { enabled: false } });
      for (const run of [() => auditor.audit(url), () => auditor.auditWithCrawl(url, 2, 1)]) {
        const error = await run().then(
          () => null,
          (e: unknown) => e
        );
        expect(error).toMatchObject({ code: 'credentials-in-url' });
        expect(String((error as Error).message)).not.toContain('Kx9w');
      }
      expect(requests).toBe(0);
    }
  }, 60000);

  it('keeps linked credentials out of the JSON, the console and the database', async () => {
    for (const format of ['json', 'console'] as const) {
      const { output } = await cli(`http://${host}/`, { crawl: true, maxPages: 5, save: true, format, config: config() });
      expect(output).toContain(host);
      expect(output).not.toContain(SECRET);
    }
    const json = await cli(`http://${host}/`, { crawl: true, maxPages: 5, format: 'json', config: config(['[output]', 'save = false']) });
    // The query string the site published is kept
    expect(json.output).toContain(`http://${host}/private?tab=1`);
    expect(stored()).toContain(host);
    expect(stored()).not.toContain(SECRET);
  }, 60000);

  it('keeps them out of the MCP reply and the stored audit it reads back', async () => {
    const mcp = createMcpServer({ allowPrivate: false, allowHosts: [host], config: config() });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverTransport);
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(clientTransport);
    const text = async (name: string, args: Record<string, unknown>) =>
      ((await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }> }).content[0].text;

    for (const password of AWKWARD_PASSWORDS) {
      for (const crawl of [false, true]) {
        requests = 0;
        const refused = await text('audit_url', { url: `http://admin:${password}@${host}/`, crawl, maxPages: 2, waitS: 25 });
        expect(refused).not.toContain('Kx9w');
        expect(JSON.parse(refused)).toMatchObject({ code: 'credentials-in-url' });
        // Not even robots.txt is read for the crawl estimate
        expect(requests).toBe(0);
      }
    }

    const done = await text('audit_url', { url: `http://${host}/`, crawl: true, maxPages: 5, waitS: 25 });
    expect(done).not.toContain(SECRET);
    const auditId = (JSON.parse(done) as { summary: { auditId: string } }).summary.auditId;
    expect(auditId).toBeTruthy();
    for (const [name, args] of [
      ['get_audit', { id: auditId }],
      ['get_findings', { id: auditId, limit: 200 }],
    ] as const) {
      const reply = await text(name, args);
      expect(reply).toContain(host);
      expect(reply).not.toContain(SECRET);
    }
  }, 60000);
});
