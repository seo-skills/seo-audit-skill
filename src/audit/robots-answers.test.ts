/**
 * What a run says of a /robots.txt that did not come with 200, asked over the
 * network as an audit asks it: the rules read the run's one reading of the file.
 */
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { RuleResult } from '../types.js';
import { loadRobotsSnapshot } from '../crawler/robots.js';
import { Auditor } from './auditor.js';

let server: http.Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

const BLOCKED = '<html><head><title>Attention</title></head><body><h1 data-translate="block_headline">Sorry, you have been blocked</h1></body></html>';
const PLAIN = '<html><body><h1>Forbidden</h1></body></html>';

/** A site with a start page, and this answer at /robots.txt and /lic.xml; `null` breaks the connection */
async function serve(robots: { status: number; body: string }, license: number | null = 404): Promise<string> {
  server = http.createServer((req, res) => {
    if (req.url === '/') return void res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><html lang="en"><head><title>Shop</title></head><body><h1>Shop</h1></body></html>');
    if (req.url === '/robots.txt') return void res.writeHead(robots.status, { 'content-type': robots.status === 200 ? 'text/plain' : 'text/html' }).end(robots.body);
    if (req.url === '/lic.xml' && license === null) return void req.socket.destroy();
    res.writeHead(req.url === '/lic.xml' ? license! : 404).end();
  });
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const RULES = ['technical-robots-txt-exists', 'technical-robots-txt-valid', 'geo-ai-bot-access', 'geo-rsl-license', 'geo-content-signals'];
async function audit(...site: Parameters<typeof serve>): Promise<Record<string, RuleResult>> {
  const auditor = new Auditor({ enableRules: RULES, measureCwv: false, includePassed: true, externalLinks: { enabled: false } });
  const { categoryResults } = await auditor.audit(`${await serve(...site)}/`);
  return Object.fromEntries(categoryResults.flatMap(({ results }) => results).filter(({ ruleId }) => RULES.includes(ruleId)).map((result) => [result.ruleId, result]));
}

describe('a robots.txt that is refused', () => {
  it.each([403, 503])('FIXED by bot protection with %i says nothing about the file', async (status) => {
    const got = await audit({ status, body: BLOCKED });
    expect(got['technical-robots-txt-exists']).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', message: expect.stringContaining('bot protection') });
    expect(got['technical-robots-txt-valid'].message).not.toContain('technical-robots-txt-exists');
  });

  it('by the site itself is a finding, and is no missing file', async () => {
    const got = await audit({ status: 403, body: PLAIN });
    expect(got['technical-robots-txt-exists'].status).toBe('fail');
    expect(got['technical-robots-txt-valid'].message).toContain('technical-robots-txt-exists reports it');
    for (const id of ['geo-ai-bot-access', 'geo-rsl-license', 'geo-content-signals']) {
      expect(got[id]).toMatchObject({ status: 'pass', message: expect.stringContaining('HTTP 403') });
      expect(got[id].message).not.toContain('has no robots.txt');
    }
  });

  it('is told apart from one that is not there', async () => {
    const got = await audit({ status: 404, body: PLAIN });
    expect(got['technical-robots-txt-exists'].status).toBe('fail');
    expect(got['geo-ai-bot-access']).toMatchObject({ status: 'pass', message: expect.stringContaining('has no robots.txt') });
  });
});

describe('the reading of a refused robots.txt', () => {
  it('is what it was, with the word that bot protection answered', async () => {
    const origin = await serve({ status: 403, body: BLOCKED });
    expect(await loadRobotsSnapshot(origin)).toEqual({ url: `${origin}/robots.txt`, origin, outcome: 'absent', status: 403, botProtection: true });
  });

  it('carries no such word for a page of the site', async () => {
    const origin = await serve({ status: 403, body: PLAIN });
    expect(await loadRobotsSnapshot(origin)).toEqual({ url: `${origin}/robots.txt`, origin, outcome: 'absent', status: 403 });
  });

  it('keeps its status when the page about it never ends', async () => {
    server = http.createServer((_, res) => void res.writeHead(403, { 'content-type': 'text/html' }).write('<html>'));
    await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect(await loadRobotsSnapshot(origin, { timeoutMs: 300 })).toEqual({ url: `${origin}/robots.txt`, origin, outcome: 'absent', status: 403 });
  });
});

describe('the target of a License line', () => {
  const robots = { status: 200, body: 'User-agent: *\nAllow: /\nLicense: /lic.xml\n' };

  it('FIXED that gives no answer is not called broken', async () => {
    expect((await audit(robots, null))['geo-rsl-license']).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', message: expect.stringContaining('no answer') });
  });

  it('that is not there still is', async () => {
    expect((await audit(robots, 404))['geo-rsl-license'].status).toBe('warn');
  });

  it('that no request can reach still is', async () => {
    expect((await audit({ ...robots, body: 'License: mailto:law@shop.test\n' }))['geo-rsl-license'].status).toBe('warn');
  });
});
