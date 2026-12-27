/**
 * The certificate reading and the two rules that judge it, against real
 * handshakes with a local server.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as https from 'node:https';
import * as net from 'node:net';
import tls from 'node:tls';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../rules/loader.js';
import { Auditor, type AuditorOptions } from '../audit/auditor.js';
import { AuditAbortedError, type AuditError } from '../shared/errors.js';
import * as http from 'node:http';
import { createTestContext } from '../testing/test-context.js';
import { sslExpiryRule } from '../rules/security/ssl-expiry.js';
import { sslProtocolRule } from '../rules/security/ssl-protocol.js';
import type { AuditResult, RuleOptionValues, RuleResult } from '../types.js';
import { runWithNetPolicy, type NetPolicy } from './policy.js';
import { testCertificate } from './test-certificate.js';
import { isTlsUnreadable, readCertificate, type TlsCertificate, type TlsReading } from './tls.js';
import { UrlService } from './url-service.js';

vi.unmock('./tls.js');

const DAY = 86_400_000;
const PAGES = 8;
const html = `<!doctype html><html lang="en"><head><title>A page</title></head><body><main><h1>A page</h1>
  ${Array.from({ length: PAGES }, (_, i) => `<a href="/p/${i}">Page ${i}</a>`).join(' ')}</main></body></html>`;

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function listen(server: net.Server): Promise<number> {
  const sockets = new Set<net.Socket>();
  server.on('connection', (socket) => sockets.add(socket));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  cleanups.push(() => {
    for (const socket of sockets) socket.destroy();
    return new Promise((done) => server.close(done));
  });
  return (server.address() as net.AddressInfo).port;
}

/** An https server whose certificate is `age` days old and has `left` days left */
async function serve(age: number, left: number, options: https.ServerOptions = {}) {
  const now = Date.now();
  const certificate = testCertificate(now - age * DAY, now + left * DAY);
  const seen = { connections: 0, handshakes: 0, withRequest: new Set<unknown>(), pages: 0 };
  const server = https.createServer({ ...certificate, ...options }, (req, res) => {
    seen.withRequest.add(req.socket);
    const page = /^\/(p\/\d+)?$/.test(req.url ?? '');
    if (page && req.method === 'GET') seen.pages++;
    res.writeHead(page ? 200 : 404, { 'content-type': 'text/html' }).end(page ? html : '');
  });
  server.on('connection', () => seen.connections++);
  server.on('secureConnection', () => seen.handshakes++);
  server.on('tlsClientError', () => {});
  const port = await listen(server);
  return {
    url: `https://127.0.0.1:${port}/`,
    port,
    seen,
    certificate,
    /** As the certificate has it, to the second */
    validTo: `${new Date(now + left * DAY).toISOString().slice(0, 19)}.000Z`,
    /** Handshakes that asked for nothing after */
    probes: () => seen.handshakes - seen.withRequest.size,
  };
}

const read = (url: string, timeoutMs = 5000) => readCertificate(url, { timeoutMs });

const judge = async (reading: TlsReading | undefined, options?: RuleOptionValues): Promise<RuleResult> =>
  sslExpiryRule.run(createTestContext(html, { url: 'https://127.0.0.1/', tls: reading }), options);

/** Read a certificate from a server; it signs itself, so its trust is set aside to judge its dates */
async function dated(age: number, left: number): Promise<TlsCertificate> {
  const reading = await read((await serve(age, left)).url);
  if (isTlsUnreadable(reading)) throw new Error(reading.message);
  return { ...reading, untrusted: null };
}

describe('reading a certificate', () => {
  it('gives its dates, issuer, names and the TLS version', async () => {
    const { url, port } = await serve(30, 60);
    const reading = (await read(url)) as TlsCertificate;
    expect(reading).toMatchObject({
      host: `127.0.0.1:${port}`,
      issuer: { organization: 'Test Authority', name: 'Test CA 1' },
      subject: 'Test CA 1',
      altNames: ['localhost', '127.0.0.1'],
      protocol: 'TLSv1.3',
      untrusted: 'DEPTH_ZERO_SELF_SIGNED_CERT',
    });
    expect((reading.validTo - reading.validFrom) / DAY).toBeCloseTo(90, 3);
    expect((reading.validTo - reading.checkedAt) / DAY).toBeCloseTo(60, 3);
  });

  it('says why it could not: refused, no handshake in time, not TLS, a closed connection', async () => {
    const closed = net.createServer();
    const port = await new Promise<number>((done) => closed.listen(0, '127.0.0.1', () => done((closed.address() as net.AddressInfo).port)));
    await new Promise((done) => closed.close(done));
    expect(await read(`https://127.0.0.1:${port}/`)).toMatchObject({ failure: 'refused' });

    const silent = await listen(net.createServer());
    expect(await read(`https://127.0.0.1:${silent}/`, 100)).toMatchObject({ failure: 'timeout' });
    const plain = await listen(net.createServer((socket) => void socket.on('error', () => {}).resume().end('HTTP/1.1 400 Bad Request\r\n\r\n')));
    expect(await read(`https://127.0.0.1:${plain}/`)).toMatchObject({ failure: 'network' });
    const rude = await listen(net.createServer((socket) => void socket.destroy()));
    expect(await read(`https://127.0.0.1:${rude}/`)).toMatchObject({ failure: 'network' });
  });

  it('respects the private-address policy, and reaches a pinned or allowed host', async () => {
    const { port, seen } = await serve(30, 60);
    const under = (policy: Partial<NetPolicy>, host: string) =>
      runWithNetPolicy({ blockPrivate: true, allowHosts: new Set(), ...policy }, () => read(`https://${host}:${port}/`));

    expect(await under({}, '127.0.0.1')).toMatchObject({ failure: 'private-address' });
    expect(await under({}, 'localhost')).toMatchObject({ failure: 'private-address' });
    expect(seen.connections).toBe(0);

    expect(await under({ pinnedHosts: new Map([['intranet.test', ['127.0.0.1']]]) }, 'intranet.test')).toMatchObject({
      protocol: 'TLSv1.3',
      untrusted: 'DEPTH_ZERO_SELF_SIGNED_CERT',
    });
    expect(await under({ allowHosts: new Set([`127.0.0.1:${port}`]) }, '127.0.0.1')).toMatchObject({ protocol: 'TLSv1.3' });
  });

  it('is asked once per host, and stops with the run', async () => {
    const { url, port, seen } = await serve(30, 60);
    const urls = new UrlService({ siteUrl: url });
    const readings = await Promise.all(Array.from({ length: 50 }, (_, i) => urls.certificate(`${url}p/${i}`)));
    expect(new Set(readings).size).toBe(1);
    expect(seen.connections).toBe(1);
    await urls.certificate(`https://localhost:${port}/`);
    expect(seen.connections).toBe(2);
    expect(urls.requestCount).toBe(0);

    const silent = await listen(net.createServer());
    const run = new AbortController();
    const cancelled = new UrlService({ signal: run.signal, timeoutMs: 60_000 }).certificate(`https://127.0.0.1:${silent}/`);
    setTimeout(() => run.abort(), 50);
    await expect(cancelled).rejects.toBeInstanceOf(AuditAbortedError);
  });
});

describe('security-ssl-expiry', () => {
  it.each([
    // [days old, days left, verdict]
    ['a 90-day certificate with 60 days left', 30, 60, 'pass'],
    ['a 90-day certificate with 20 days left, past its usual renewal but in no danger', 70, 20, 'pass'],
    ['a 90-day certificate with 5 days left', 85, 5, 'warn'],
    ['a 90-day certificate with 1 day left', 89, 1, 'fail'],
    ['a 398-day certificate with 20 days left', 378, 20, 'pass'],
    ['a 398-day certificate with 13 days left', 385, 13, 'warn'],
    ['a 45-day certificate at its renewal, 15 days left', 30, 15, 'pass'],
    ['a 45-day certificate with 6 days left', 39, 6, 'warn'],
    ['a 14-day certificate at a late renewal, 3 days left', 11, 3, 'pass'],
    ['a 6-day certificate at half-life', 3, 3, 'pass'],
    ['a 6-day certificate with 18 hours left', 5.25, 0.75, 'warn'],
    ['a 6-day certificate with 2 hours left', 5.9, 0.1, 'fail'],
    ['an expired certificate', 95, -5, 'fail'],
    ['a certificate that is not valid yet', -2, 88, 'fail'],
  ])('%s', async (_name, age, left, verdict) => {
    const result = await judge(await dated(age, left));
    expect(result.status, result.message).toBe(verdict);
    expect(result.details!['daysLeft']).toBeCloseTo(left, 0);
  });

  it('names the days, the date and the issuer', async () => {
    const reading = await dated(85, 5.5);
    const date = new Date(reading.validTo).toISOString();
    const result = await judge(reading);
    expect(result.message).toBe(`The certificate of ${reading.host} (issued by Test Authority) expires in 5 days, on ${date.slice(0, 10)}`);
    expect(result.details).toMatchObject({ daysLeft: 5.5, expires: date, issuer: 'Test Authority, Test CA 1', lifetimeDays: 90.5, warnUnderDays: 14, failUnderDays: 2 });
    expect((await judge(await dated(95, -5.5))).message).toMatch(/ expired on \d{4}-\d\d-\d\d, 5 days ago; /);
    expect((await judge(await dated(-2, 88))).message).toMatch(/ is not valid until \d{4}-\d\d-\d\d; /);
  });

  it('takes its days from the options, never past the share of the lifetime', async () => {
    const yearly = await dated(370, 28);
    expect((await judge(yearly)).status).toBe('pass');
    expect((await judge(yearly, { warn_days: 30, fail_days: 2 })).status).toBe('warn');
    expect((await judge(await dated(62, 28), { warn_days: 30, fail_days: 2 })).status).toBe('pass');
    expect((await judge(await dated(85, 5), { warn_days: 0, fail_days: 0 })).status).toBe('pass');
  });

  it('fails a certificate this machine does not trust, when the page was fetched without verification', async () => {
    const result = await judge(await read((await serve(30, 60)).url));
    expect(result).toMatchObject({ status: 'fail', details: { untrusted: 'DEPTH_ZERO_SELF_SIGNED_CERT' } });
  });

  it('leaves an HTTP page to security-https, and measures nothing when there is no reading', async () => {
    expect(await sslExpiryRule.run(createTestContext(html, { url: 'http://example.com/' }))).toMatchObject({
      status: 'not-measured',
      reason: 'not-applicable',
      message: 'Page is served without HTTPS, so there is no certificate to check (counted under security-https)',
      details: { isHttps: false, countedUnder: 'security-https' },
    });
    for (const reading of [undefined, { host: 'example.com', checkedAt: 0, failure: 'timeout', message: 'slow' } as const]) {
      expect(await judge(reading)).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', weight: 0 });
    }
  });
});

describe('security-ssl-protocol', () => {
  const version = async (reading: TlsReading | undefined, url = 'https://127.0.0.1/') => sslProtocolRule.run(createTestContext(html, { url, tls: reading }));

  it('passes TLS 1.3 and a server that has only 1.2', async () => {
    expect(await version(await read((await serve(1, 80)).url))).toMatchObject({ status: 'pass', details: { protocol: 'TLSv1.3' } });
    const result = await version(await read((await serve(1, 80, { maxVersion: 'TLSv1.2' })).url));
    expect(result).toMatchObject({ status: 'pass', details: { protocol: 'TLSv1.2' } });
    expect(result.message).toMatch(/served over TLS 1\.2$/);
  });

  it('fails TLS 1.0 and 1.1', async () => {
    const reading = await dated(1, 80);
    for (const [protocol, words] of [['TLSv1', 'TLS 1.0'], ['TLSv1.1', 'TLS 1.1']] as const) {
      const result = await version({ ...reading, protocol });
      expect(result.status).toBe('fail');
      expect(result.message).toContain(words);
    }
  });

  it('measures nothing on HTTP, or without a reading', async () => {
    expect(await version(undefined, 'http://example.com/')).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    expect(await version(undefined)).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    expect(await version({ ...(await dated(1, 80)), protocol: null })).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  });

  it('reads an old version when Node is allowed to speak it', async () => {
    const saved = [tls.DEFAULT_MIN_VERSION, tls.DEFAULT_CIPHERS] as const;
    cleanups.push(() => void ([tls.DEFAULT_MIN_VERSION, tls.DEFAULT_CIPHERS] = saved));
    const { url } = await serve(1, 80, { minVersion: 'TLSv1', maxVersion: 'TLSv1.1', ciphers: 'DEFAULT@SECLEVEL=0' });
    expect(await read(url)).toHaveProperty('failure', 'network');
    tls.DEFAULT_MIN_VERSION = 'TLSv1';
    tls.DEFAULT_CIPHERS = 'DEFAULT@SECLEVEL=0';
    expect(await version(await read(url))).toMatchObject({ status: 'fail', details: { protocol: 'TLSv1.1' } });
  });
});

describe('an audit', () => {
  const auditor = (options: AuditorOptions = {}) => new Auditor({ perHostDelayMs: 0, delayMs: 0, includePassed: true, externalLinks: { enabled: false }, ...options });
  const resultsOf = (result: AuditResult, ruleId: string) => result.categoryResults.flatMap((category) => category.results).filter((one) => one.ruleId === ruleId);

  it('reads the certificate once for a concurrent crawl, and reports the trust a relaxed run skipped', async () => {
    vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0');
    const { url, seen, probes } = await serve(30, 60);
    const result = await auditor().auditWithCrawl(url, PAGES, 4);
    expect(seen.pages).toBeGreaterThanOrEqual(PAGES);
    expect(probes()).toBe(1);
    const verdicts = resultsOf(result, 'security-ssl-expiry');
    expect(verdicts).toHaveLength(PAGES);
    expect(verdicts.every((one) => one.status === 'fail' && one.details!['untrusted'] === 'DEPTH_ZERO_SELF_SIGNED_CERT')).toBe(true);
  });

  it.skipIf(!tls.setDefaultCACertificates)('ends with the date when the start page\'s certificate is outside it, and fetches nothing', async () => {
    const trusted = tls.getCACertificates('default');
    cleanups.push(() => tls.setDefaultCACertificates(trusted));
    const errorOf = async ({ certificate }: Awaited<ReturnType<typeof serve>>, run: () => Promise<unknown>) => {
      tls.setDefaultCACertificates([...trusted, certificate.cert]);
      return (await run().then(() => null, (error: unknown) => error)) as AuditError;
    };
    const expired = await serve(95, -5.5);
    const expires = expired.validTo.slice(0, 10);
    for (const run of [() => auditor().audit(expired.url), () => auditor().auditWithCrawl(expired.url, 3, 2)]) {
      const error = await errorOf(expired, run);
      expect(error).toMatchObject({ code: 'tls', details: { certificate: { host: new URL(expired.url).host, problem: 'expired', expires: expired.validTo } } });
      expect(error.message).toContain(`(issued by Test Authority) expired on ${expires}, 5 days ago.`);
      expect(error.hint).toContain('Renew');
    }
    expect(expired.seen.pages).toBe(0);

    // The certificate that failed is the redirect target's, not the start URL's
    const start = http.createServer((_req, res) => void res.writeHead(301, { location: expired.url }).end());
    const port = await listen(start);
    expect((await errorOf(expired, () => auditor().audit(`http://127.0.0.1:${port}/`))).message).toContain(`expired on ${expires}`);

    const early = await serve(-2, 88);
    expect(await errorOf(early, () => auditor().audit(early.url))).toMatchObject({ code: 'tls', details: { certificate: { problem: 'not-yet-valid' } } });
  });

  it('keeps the plain error for a certificate inside its dates', async () => {
    const { url } = await serve(30, 60);
    await expect(auditor().audit(url)).rejects.toMatchObject({ message: 'fetch failed', cause: { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' } });
  });

  it('reads none when neither rule runs', async () => {
    vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0');
    const { url, probes } = await serve(30, 60);
    await auditor({ disableRules: ['security-ssl-*'] }).audit(url);
    expect(probes()).toBe(0);
  });

  it.skipIf(!tls.setDefaultCACertificates)('scores a trusted certificate by its days, and keeps the number', async () => {
    const [good, ending] = [await serve(30, 60), await serve(85, 5)];
    const trusted = tls.getCACertificates('default');
    cleanups.push(() => tls.setDefaultCACertificates(trusted));

    const score = async ({ url, certificate }: typeof good) => {
      tls.setDefaultCACertificates([...trusted, certificate.cert]);
      const run = auditor({ categories: ['security'] });
      const result = await run.audit(url);
      expect(resultsOf(result, 'security-ssl-protocol')[0]).toMatchObject({ status: 'pass' });
      return { score: result.categoryResults[0]!.score, status: resultsOf(result, 'security-ssl-expiry')[0]!.status, days: run.getPageRecords()[0]!.metrics['cert_days_left'] };
    };
    const [before, after] = [await score(good), await score(ending)];
    expect(before).toMatchObject({ status: 'pass', days: 60 });
    expect(after).toMatchObject({ status: 'warn', days: 5 });
    expect(after.score).toBeLessThan(before.score);
    expect(good.probes()).toBe(1);
  });

  it('is not scored on a certificate it could not read', async () => {
    // The page comes from the stub; nothing answers a handshake on its port
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => new Response(/:1\/$/.test(String(input)) ? html : null, { status: /:1\/$/.test(String(input)) ? 200 : 404, headers: { 'content-type': 'text/html' } }));
    const url = 'https://127.0.0.1:1/';
    const result = await auditor().audit(url);
    for (const ruleId of ['security-ssl-expiry', 'security-ssl-protocol']) {
      expect(resultsOf(result, ruleId)).toMatchObject([{ status: 'not-measured', reason: 'could-not-verify' }]);
    }
    const without = await auditor({ disableRules: ['security-ssl-*'] }).audit(url);
    const security = (one: AuditResult) => one.categoryResults.find((category) => category.categoryId === 'security')!.score;
    expect(result.overallScore).toBe(without.overallScore);
    expect(security(result)).toBe(security(without));
  });

  it('replays the certificate it recorded, without a connection', async () => {
    vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0');
    const dir = mkdtempSync(join(tmpdir(), 'seomator-tls-replay-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const { url, seen } = await serve(30, 60);
    const recorded = await auditor({ replay: { mode: 'record', dir } }).audit(url);
    const connections = seen.connections;
    const replaying = auditor({ replay: { mode: 'playback', dir } });
    const played = await replaying.audit(url);
    expect(seen.connections).toBe(connections);
    expect(resultsOf(played, 'security-ssl-expiry')).toEqual(resultsOf(recorded, 'security-ssl-expiry'));
    expect(replaying.getReplayManifest()!.misses).toEqual([]);

    rmSync(join(dir, 'tls.json'));
    const missing = await replaying.audit(url);
    expect(resultsOf(missing, 'security-ssl-expiry')).toMatchObject([{ status: 'not-measured', details: { failure: 'replay-miss' } }]);
    expect(replaying.getReplayManifest()!.misses).toEqual([{ method: 'TLS', url: url.slice(0, -1), purposes: ['rule'] }]);
  });
});
