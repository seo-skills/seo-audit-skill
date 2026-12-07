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
import { createMcpServer } from '../mcp/server.js';
import '../rules/loader.js';

const SECRET = 'hunter2secret';

let server: http.Server;
let host: string;
let home: string;

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-credentials-'));
  process.env['SEOMATOR_HOME'] = home;
  server = http.createServer((req, res) => {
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
  it('refuses an entry URL that carries them, without repeating them', async () => {
    for (const crawl of [false, true]) {
      const { output, exitCode } = await cli(`http://admin:${SECRET}@${host}/`, { crawl, config: config(['[output]', 'save = false']) });
      expect(exitCode).toBe(2);
      expect(JSON.parse(output.slice(output.indexOf('{')))).toMatchObject({ error: true });
      expect(output).not.toContain(SECRET);
    }
  });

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

    const refused = await text('audit_url', { url: `http://admin:${SECRET}@${host}/`, waitS: 25 });
    expect(refused).not.toContain(SECRET);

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
