/**
 * A report names its audit, the version that made it and the commands that
 * read the rest of it, and each of those commands answers when it is run.
 * Through the real program in cli.ts, on a local site.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import { getVersion } from '../version.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-origin-'));
const originalArgv = process.argv;
const originalHome = process.env['SEOMATOR_HOME'];
let server: http.Server;
let site: string;

beforeAll(async () => {
  process.env['SEOMATOR_NO_UPDATE_CHECK'] = '1';
  process.env['SEOMATOR_HOME'] = path.join(root, 'home');
  const pages: Record<string, string> = {
    '/': '<a href="/a">A</a><a href="/b">B</a><a href="/gone-1">One</a>',
    '/a': '<a href="/">Home</a><a href="/gone-2">Two</a>',
    '/b': '<a href="/">Home</a><a href="/gone-2">Two</a><a href="/gone-3">Three</a>',
  };
  server = http.createServer((req, res) => {
    const body = pages[req.url ?? ''];
    res.writeHead(body ? 200 : 404, { 'content-type': 'text/html' }).end(`<!doctype html><html lang="en"><title>Page ${req.url}</title><main>${body ?? ''}</main></html>`);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = 0;
});
afterAll(() => {
  server?.close();
  process.argv = originalArgv;
  if (originalHome === undefined) delete process.env['SEOMATOR_HOME'];
  else process.env['SEOMATOR_HOME'] = originalHome;
  delete process.env['SEOMATOR_NO_UPDATE_CHECK'];
  fs.rmSync(root, { recursive: true, force: true });
});

/** Run `seomator <args>`; it is done once it printed its answer, or set its exit code */
async function run(...args: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  let code: number | undefined;
  vi.spyOn(process, 'cwd').mockReturnValue(root);
  vi.spyOn(console, 'log').mockImplementation((...line) => void out.push(`${line.join(' ')}\n`));
  vi.spyOn(console, 'error').mockImplementation((...line) => void err.push(`${line.join(' ')}\n`));
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => out.push(String(text)) > 0);
  vi.spyOn(process, 'exit').mockImplementation((status) => {
    code ??= Number(status ?? 0);
    throw new Error('exit');
  });
  process.exitCode = undefined;
  process.argv = ['node', 'seomator', ...args];
  vi.resetModules();
  await import('../cli.js');
  const audits = args[0] === 'audit';
  await vi.waitFor(() => expect((!audits && (out.length > 0 || err.some((line) => line.startsWith('Wrote ')))) || (code ?? process.exitCode) !== undefined).toBe(true), { timeout: 40_000 });
  vi.restoreAllMocks();
  return { code: code ?? Number(process.exitCode ?? 0), out: out.join(''), err: err.join('') };
}

const audit = (...args: string[]) => run('audit', site, '--no-cwv', ...args);
const words = (command: string) => command.replace(/^seomator /, '').split(' ');

describe('what a report says of where it comes from', { timeout: 120_000 }, () => {
  it('leads to the rest of the audit, by commands that work', async () => {
    const first = JSON.parse((await audit('--crawl', '--format', 'json')).out).origin;
    expect(first).toMatchObject({ engineVersion: getVersion(), auditId: expect.stringMatching(/^\d{4}-\d\d-\d\d-[0-9a-f]{6}$/) });
    // Nothing to compare the first audit of a site with
    expect(Object.keys(first.commands).sort()).toEqual(['findings', 'links', 'page', 'pages']);

    const file = path.join(root, 'report.md');
    const second = await audit('--crawl', '--format', 'markdown', '-o', file);
    const markdown = fs.readFileSync(file, 'utf-8');
    const id = /\*\*Audit:\*\* `([^`]+)`/.exec(markdown)![1]!;
    expect(id).not.toBe(first.auditId);
    expect(markdown).toContain(`**SEOmator:** ${getVersion()}`);
    // A report in a file: the terminal says the id
    expect(second.err).toContain(`Saved as ${id} — compare with: seomator compare --from ${first.auditId} --to ${id}`);

    const llm = (await run('report', id, '--format', 'json')).out;
    const { commands, previousAuditId } = JSON.parse(llm).result.origin;
    expect(previousAuditId).toBe(first.auditId);
    for (const command of Object.values<string>(commands)) expect(markdown).toContain(`\`${command}\``);

    const pages = await run(...words(commands.pages.replace('RULE_ID', 'links-broken-internal')));
    expect(pages.out.trim().split('\n').slice(1).map((line) => line.trim()).sort()).toEqual([site, `${site}a`, `${site}b`]);
    const links = JSON.parse((await run(...words(commands.links))).out);
    expect(links.rows.map((row: { target: { url: string } }) => row.target.url).sort()).toEqual([1, 2, 3].map((n) => `${site}gone-${n}`));
    // To a file: nobody has to redirect tens of megabytes
    const everything = path.join(root, words(commands.findings).at(-1)!);
    expect(await run(...words(commands.findings).slice(0, -1), everything)).toMatchObject({ code: 0, out: '' });
    expect(JSON.parse(fs.readFileSync(everything, 'utf-8')).findings.length).toBeGreaterThan(3);
    const page = JSON.parse((await run(...words(commands.page.replace('PAGE_URL', `${site}a`)))).out);
    expect(page).toMatchObject({ url: `${site}a`, page: { statusCode: 200 }, audit: { auditId: id } });
    expect(page.findings.map((found: { ruleId: string }) => found.ruleId)).toContain('links-broken-internal');
    // An agent that may not redirect output has to be able to run them
    for (const command of Object.values<string>(commands)) expect(command).not.toContain('>');
    const compared = await run(...words(commands.compare));
    expect(compared).toMatchObject({ code: 0 });
    expect(compared.out).toContain(id);
  });

  it('offers no command for an audit that is not stored', async () => {
    const { origin } = JSON.parse((await audit('--no-save', '--format', 'json')).out);
    expect(origin).toEqual({ engineVersion: getVersion() });
    const llm = (await audit('--no-save', '--format', 'llm')).out;
    expect(llm).toContain(`<origin seomator="${getVersion()}"/>`);
    const markdown = (await audit('--no-save', '--format', 'markdown')).out;
    expect(markdown).toContain(`**SEOmator:** ${getVersion()}`);
    for (const text of [llm, markdown]) expect(text).not.toMatch(/seomator (pages|links|report|compare) /);
  });
});
