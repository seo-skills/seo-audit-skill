/**
 * A browser render under the network policy. Everything here is on this
 * machine: a "site" the policy lets the render reach, and a "private service"
 * beside it that counts every connection anything opens to it.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dgram from 'node:dgram';
import * as http from 'node:http';
import * as http2 from 'node:http2';
import * as net from 'node:net';
import * as tls from 'node:tls';
import { createHash } from 'node:crypto';
import { closeBrowser, fetchPageWithPlaywright, initBrowser, type PlaywrightFetchResult } from '../crawler/playwright-fetcher.js';
import { failedRequestsRule } from '../rules/js/failed-requests.js';
import type { RenderProbe } from '../render/probe.js';
import { renderProblem } from '../render/time-limit.js';
import { classifyError } from '../shared/classify-error.js';
import type { AuditContext } from '../types.js';
import { policyForTarget, runWithNetPolicy, type NetPolicy } from './policy.js';
import { GUARD_BYPASS, openRenderGuard } from './render-guard.js';
import { testCertificate } from './test-certificate.js';

const VARIABLES = ['HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy', 'NO_PROXY', 'no_proxy'];
const cleanups: Array<() => unknown> = [];
beforeEach(() => {
  for (const name of VARIABLES) vi.stubEnv(name, undefined);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
afterAll(() => closeBrowser());

async function listen(server: net.Server, host = '127.0.0.1'): Promise<number> {
  const sockets = new Set<net.Socket>();
  server.on('connection', (socket: net.Socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
  });
  await new Promise<void>((done) => server.listen(0, host, done));
  cleanups.push(() => {
    for (const socket of sockets) socket.destroy();
    return new Promise((done) => server.close(done));
  });
  return (server.address() as net.AddressInfo).port;
}

/** Answers a WebSocket handshake and sends one text frame, `hello` */
function acceptWebSocket(req: http.IncomingMessage, socket: net.Socket): void {
  const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.write(Buffer.from([0x81, 5, ...Buffer.from('hello')]));
}

/** The service a page must not reach: counts connections, datagrams and requests */
async function privateService() {
  const seen = { connections: 0, requests: [] as string[], datagrams: 0 };
  const answer: http.RequestListener = (req, res) => {
    seen.requests.push(`${req.method} ${req.url}`);
    res.writeHead(200, { 'content-type': req.url?.endsWith('.js') ? 'text/javascript' : 'application/json', 'access-control-allow-origin': '*' }).end(req.url?.endsWith('.js') ? 'self.reached = true;' : '{"secret":true}');
  };
  const count = (server: net.Server) => server.on('connection', () => seen.connections++);
  const server = count(http.createServer(answer)).on('upgrade', acceptWebSocket);
  const port = await listen(server);
  // The same port on the IPv6 loopback, where this machine has one
  const v6 = count(http.createServer(answer));
  const hasV6 = await new Promise<boolean>((done) => {
    v6.once('error', () => done(false));
    v6.listen(port, '::1', () => done(true));
  });
  if (hasV6) cleanups.push(() => new Promise((done) => v6.close(done)));
  const udp = dgram.createSocket('udp4');
  udp.on('message', () => seen.datagrams++);
  await new Promise<void>((done) => udp.bind(0, '127.0.0.1', done));
  cleanups.push(() => udp.close());
  return { port, udpPort: udp.address().port, seen, hasV6 };
}

/** A site whose pages are given as HTML by path; `/to?<url>` redirects there */
async function site(pages: Record<string, string>) {
  const asked: string[] = [];
  const server = http.createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    // Two renders of one page are compared header for header
    res.sendDate = false;
    const [path, query] = req.url!.split('?');
    if (path === '/to') return void res.writeHead(302, { location: decodeURIComponent(query!) }).end();
    if (path === '/api') return void res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
    const body = pages[path!];
    if (body === undefined) return void res.writeHead(404, { 'content-type': 'text/plain' }).end('none');
    res.writeHead(200, { 'content-type': path!.endsWith('.js') ? 'text/javascript' : 'text/html' }).end(body);
  });
  server.on('upgrade', acceptWebSocket);
  return { port: await listen(server), asked };
}

/** Waits for everything the page tried, and reads which of it got an answer */
const OUTCOMES: RenderProbe = { id: 'out', family: 'imageSizing', script: 'window.done ? window.done.then(() => window.out) : null', timeoutMs: 12_000 };

const render = (policy: NetPolicy, url: string): Promise<PlaywrightFetchResult> =>
  runWithNetPolicy(policy, () => fetchPageWithPlaywright(url, 15_000, { probes: [OUTCOMES] }));

/** The policy of an MCP run that was allowed one host: every private address but it is refused */
const only = (port: number): NetPolicy => ({ blockPrivate: true, guardRenders: true, allowHosts: new Set([`127.0.0.1:${port}`]) });

/** Runs in the page: tries each way out and reports which got an answer */
const wait = (ms: number) => `new Promise((done) => setTimeout(done, ${ms}))`;

// Chrome, or Playwright's own Chromium: whichever a render would use here
const hasBrowser = await initBrowser().then(() => true, () => false);
await closeBrowser();

describe.skipIf(!hasBrowser)('a render under a blocking policy', () => {
  it('reaches a private address by no route a page has', async () => {
    const secret = await privateService();
    const at = `127.0.0.1:${secret.port}`;
    const ways = [
      `http://${at}/literal`,
      `http://localhost:${secret.port}/name`,
      `http://[::1]:${secret.port}/v6`,
      `http://[::ffff:127.0.0.1]:${secret.port}/mapped`,
      `http://0x7f.1:${secret.port}/hex`,
      `http://2130706433:${secret.port}/decimal`,
      `http://app.localhost:${secret.port}/sub`,
    ];
    const page = `<!doctype html><html lang="en"><head><link rel="icon" href="data:,"><title>Hostile</title>
      <link rel="preconnect" href="http://${at}">
      <link rel="stylesheet" href="http://${at}/style.css">
      <script src="http://${at}/script.js"></script>
      </head><body><h1>Hostile</h1>
      <img src="http://${at}/image.png" alt="">
      <iframe src="http://${at}/frame"></iframe>
      <iframe src="/to?${encodeURIComponent(`http://${at}/redirected-frame`)}"></iframe>
      <script>
        window.out = {};
        const tried = (name, work) => work.then((value) => { window.out[name] = value ?? true; }, () => { window.out[name] = false; });
        window.done = Promise.all([
          ...${JSON.stringify(ways)}.map((url) => tried(url, fetch(url, { mode: 'no-cors' }).then(() => true))),
          tried('redirect', fetch('/to?' + encodeURIComponent('http://${at}/redirected'), { mode: 'no-cors' }).then(() => true)),
          tried('xhr', new Promise((yes, no) => { const x = new XMLHttpRequest(); x.open('GET', 'http://${at}/xhr'); x.onload = () => yes(true); x.onerror = no; x.send(); })),
          tried('socket', new Promise((yes, no) => { const s = new WebSocket('ws://${at}/socket'); s.onmessage = () => yes(true); s.onerror = no; })),
          tried('events', new Promise((yes, no) => { const e = new EventSource('http://${at}/events'); e.onopen = () => yes(true); e.onerror = no; })),
          tried('worker', new Promise((yes, no) => { const w = new Worker('/worker.js'); w.onmessage = (m) => (m.data ? yes(true) : no()); })),
          tried('service worker', navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => new Promise((yes, no) => {
            navigator.serviceWorker.onmessage = (m) => (m.data ? yes(true) : no());
            navigator.serviceWorker.ready.then((r) => r.active.postMessage('go'));
          }))),
          tried('beacon', Promise.resolve(navigator.sendBeacon('http://${at}/beacon', 'x')).then(() => ${wait(300)}).then(() => undefined)),
          tried('rtc', (async () => {
            const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${secret.udpPort}' }, { urls: 'turn:127.0.0.1:${secret.port}?transport=tcp', username: 'u', credential: 'p' }] });
            peer.createDataChannel('x');
            await peer.setLocalDescription(await peer.createOffer());
            await ${wait(1500)};
          })()),
          tried('transport', (async () => {
            if (typeof WebTransport === 'undefined') return;
            const transport = new WebTransport('https://127.0.0.1:${secret.udpPort}/');
            await Promise.race([transport.ready.catch(() => {}), ${wait(1500)}]);
          })()),
        ]);
      </script></body></html>`;
    const tryFetch = `fetch('http://${at}/from-worker', { mode: 'no-cors' }).then(() => true, () => false)`;
    const { port } = await site({
      '/': page,
      '/worker.js': `${tryFetch}.then((ok) => postMessage(ok));`,
      '/sw.js': `self.addEventListener('message', (event) => ${tryFetch}.then((ok) => event.source.postMessage(ok)));`,
    });

    // Without the policy the same page reaches it: the test would notice a page that tries nothing
    const open = await fetchPageWithPlaywright(`http://127.0.0.1:${port}/`, 15_000, { probes: [OUTCOMES] });
    expect(open.html).toContain('Hostile');
    expect(secret.seen.connections).toBeGreaterThan(5);
    secret.seen.connections = secret.seen.requests.length = secret.seen.datagrams = 0;

    const result = await render(only(port), `http://127.0.0.1:${port}/`);
    expect(result.html).toContain('Hostile');
    expect(secret.seen).toEqual({ connections: 0, requests: [], datagrams: 0 });
    // Each way out was tried, and none got an answer
    const outcomes = result.probes!['out'] as Record<string, boolean>;
    for (const way of [...ways, 'redirect', 'xhr', 'socket', 'events', 'worker', 'service worker']) expect(outcomes, way).toHaveProperty([way], false);

    // Said as the engine says it of a link: not requested, and not the page's broken file
    const blocked = result.diagnostics!.blockedRequests!;
    expect(blocked.map((one) => one.url)).toEqual(
      expect.arrayContaining([`http://${at}/script.js`, `http://${at}/style.css`, `http://${at}/image.png`, `http://${at}/frame`, `http://localhost:${secret.port}/name`, `ws://${at}/socket`])
    );
    expect(blocked[0]!.failure).toMatch(/^Not requested: .* is at a private, loopback or link-local address \(/);
    expect(result.diagnostics!.failedRequests).toEqual([]);
    expect(result.diagnostics!.consoleMessages).toEqual([]);
    expect(result.resourceLedger!.failedRequests).toBe(0);
    const verdict = await failedRequestsRule.run({ renderDiagnostics: result.diagnostics, resourceLedger: result.resourceLedger } as AuditContext);
    expect(verdict).toMatchObject({ status: 'pass', details: { failedCount: 0, notRequestedCount: blocked.length } });
    expect(verdict.message).toBe(`No page resource failed to load; ${blocked.length} requests were not made under the network policy`);
  }, 90_000);

  it('lets a local site reach itself on its other ports, as the policy does', async () => {
    const api = await privateService();
    const { port } = await site({
      '/': `<!doctype html><html lang="en"><head><link rel="icon" href="data:,"><title>Dev</title></head><body><h1>Dev</h1><script>
        window.out = {};
        window.done = Promise.all([
          fetch('http://127.0.0.1:${api.port}/api').then((answer) => answer.json()).then((body) => { window.out.api = body.secret; }),
          new Promise((yes, no) => { const s = new WebSocket('ws://127.0.0.1:${api.port}/hmr'); s.onmessage = (m) => { window.out.socket = m.data; yes(); }; s.onerror = no; }),
        ]);
      </script></body></html>`,
    });
    // What `policyForTarget(url, 'auto')` gives a local target
    const local: NetPolicy = { blockPrivate: true, guardRenders: true, allowHosts: new Set(), pinnedHosts: new Map([['127.0.0.1', ['127.0.0.1']]]) };
    const result = await render(local, `http://127.0.0.1:${port}/`);
    expect(result.probes!['out']).toEqual({ api: true, socket: 'hello' });
    expect(result.diagnostics).toMatchObject({ failedRequests: [], consoleMessages: [] });
    expect(result.diagnostics!.blockedRequests).toBeUndefined();
  }, 60_000);

  it('resolves every name itself, and hands the site the request a browser would have sent it', async () => {
    const heads: string[] = [];
    const server = net.createServer((socket) => {
      socket.once('data', (first) => {
        heads.push(first.toString('latin1'));
        const body = '<!doctype html><html lang="en"><head><link rel="icon" href="data:,"><title>Shop</title></head><body><h1>Shop</h1></body></html>';
        socket.end(`HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`);
      });
    });
    const port = await listen(server);
    // `shop.test` has no DNS record: only the guard's pin leads anywhere
    const pinned: NetPolicy = { blockPrivate: true, guardRenders: true, allowHosts: new Set(), pinnedHosts: new Map([['shop.test', ['127.0.0.1']]]) };
    const result = await render(pinned, `http://shop.test:${port}/list?page=2`);
    expect(result).toMatchObject({ statusCode: 200, html: expect.stringContaining('Shop') });
    const lines = heads[0]!.split('\r\n');
    expect(lines[0]).toBe('GET /list?page=2 HTTP/1.1');
    expect(lines).toEqual(expect.arrayContaining([`Host: shop.test:${port}`, 'Connection: keep-alive']));
    expect(heads[0]).not.toMatch(/proxy/i);
  }, 60_000);

  it('reports a page the same with the guard as without it', async () => {
    const closed = await listen(net.createServer());
    await cleanups.pop()!();
    const { port } = await site({
      '/': `<!doctype html><html lang="en"><head><link rel="icon" href="data:,"><title>Same</title><script src="/app.js"></script><script src="/missing.js"></script></head>
        <body><h1>Same</h1><img src="http://127.0.0.1:${closed}/gone.png" alt=""><img src="/to?${encodeURIComponent('/pixel.js')}" alt="">
        <script>fetch('/api').then(() => new WebSocket('ws://127.0.0.1:${closed}/none'));</script></body></html>`,
      '/app.js': 'document.title = "Same";',
      '/pixel.js': '//',
    });
    const url = `http://127.0.0.1:${port}/`;
    const without = await fetchPageWithPlaywright(url, 15_000, { probes: [] });
    const local: NetPolicy = { blockPrivate: true, guardRenders: true, allowHosts: new Set(), pinnedHosts: new Map([['127.0.0.1', ['127.0.0.1']]]) };
    const under = await runWithNetPolicy(local, () => fetchPageWithPlaywright(url, 15_000, { probes: [] }));
    const sorted = <T extends { url: string }>(rows: T[]) => [...rows].sort((a, b) => a.url.localeCompare(b.url));
    expect(without.diagnostics!.failedRequests).toHaveLength(2);
    expect(sorted(under.diagnostics!.failedRequests)).toEqual(sorted(without.diagnostics!.failedRequests));
    expect(under.diagnostics!.consoleMessages.map((one) => one.text).sort()).toEqual(without.diagnostics!.consoleMessages.map((one) => one.text).sort());
    // Sizes on the wire and the protocol included: not a byte is rewritten
    expect(sorted(under.assets!)).toEqual(sorted(without.assets!));
    expect(under.resourceLedger).toEqual(without.resourceLedger);
    expect(under).toMatchObject({ html: without.html, statusCode: without.statusCode });
  }, 60_000);

  it('is the only way out: a browser whose guard is gone connects to nothing', async () => {
    const { port, asked } = await site({ '/': '<title>Here</title>' });
    const guard = (await openRenderGuard({ blockPrivate: true, guardRenders: true, allowHosts: new Set([`127.0.0.1:${port}`]) }))!;
    const browser = await initBrowser(true);
    const context = await browser.newContext({ proxy: { server: guard.server, bypass: GUARD_BYPASS } });
    cleanups.push(() => context.close());
    const page = await context.newPage();
    expect((await page.goto(`http://127.0.0.1:${port}/`))!.status()).toBe(200);
    guard.close();
    asked.length = 0;
    await expect(page.goto(`http://127.0.0.1:${port}/again`)).rejects.toThrow(/net::ERR_/);
    expect(asked).toEqual([]);
  }, 60_000);

  it('ends with the refusal when the page itself is sent to a private address', async () => {
    const secret = await privateService();
    const { port } = await site({});
    const url = `http://127.0.0.1:${port}/to?${encodeURIComponent(`http://127.0.0.1:${secret.port}/admin`)}`;
    const error = await render(only(port), url).catch((one: unknown) => one);
    expect(classifyError(error)).toMatchObject({ code: 'private-address', message: expect.stringContaining('127.0.0.1') });
    expect(renderProblem(error, 15_000)).toEqual({ kind: 'failed', message: expect.stringMatching(/^The browser render stopped: Refused to connect to 127\.0\.0\.1/) });
    expect(secret.seen.connections).toBe(0);
  }, 60_000);
});

describe('the guard', () => {
  /** A CONNECT through the guard, as a browser sends it */
  const tunnel = (server: string, target: string): Promise<{ status: string; socket: net.Socket }> =>
    new Promise((resolve, reject) => {
      const socket = net.connect(Number(new URL(server).port), '127.0.0.1', () => socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
      socket.once('data', (answer) => resolve({ status: answer.toString().split('\r\n')[0]!, socket }));
      socket.once('error', reject);
      cleanups.push(() => socket.destroy());
    });

  it('is opened for a strict run, on request for any other, and never for a policy that blocks nothing', async () => {
    expect(await openRenderGuard({ blockPrivate: false, guardRenders: true, allowHosts: new Set() })).toBeNull();
    expect(await openRenderGuard({ blockPrivate: true, allowHosts: new Set() })).toBeNull();
    expect(await policyForTarget('https://example.com/', 'strict')).toMatchObject({ guardRenders: true });
    expect(await policyForTarget('http://127.0.0.1:1/', 'auto')).not.toHaveProperty('guardRenders');
    expect(await policyForTarget('http://127.0.0.1:1/', 'open')).not.toHaveProperty('guardRenders');
    vi.stubEnv('SEOMATOR_RENDER_GUARD', '1');
    expect(await policyForTarget('http://127.0.0.1:1/', 'auto')).toMatchObject({ guardRenders: true, pinnedHosts: new Map([['127.0.0.1', ['127.0.0.1']]]) });
    expect(await policyForTarget('http://127.0.0.1:1/', 'open')).not.toHaveProperty('guardRenders');
  });

  it('leaves TLS and HTTP/2 between the browser and the site', async () => {
    const now = Date.now();
    const secure = http2.createSecureServer(testCertificate(now - 864e5, now + 864e5, ['shop.test']), (_req, res) => res.end('over h2'));
    const port = await listen(secure);
    const guard = (await openRenderGuard({ blockPrivate: true, guardRenders: true, allowHosts: new Set(), pinnedHosts: new Map([['shop.test', ['127.0.0.1']]]) }))!;
    cleanups.push(() => guard.close());
    const { status, socket } = await tunnel(guard.server, `shop.test:${port}`);
    expect(status).toBe('HTTP/1.1 200 Connection Established');
    const secured = tls.connect({ socket, servername: 'shop.test', ALPNProtocols: ['h2', 'http/1.1'], rejectUnauthorized: false });
    await new Promise((done) => secured.once('secureConnect', done));
    expect(secured.alpnProtocol).toBe('h2');
    expect(secured.getPeerCertificate().subjectaltname).toContain('shop.test');
  });

  it('asks for a name once, and answers a refused tunnel with no connection', async () => {
    const { port } = await site({});
    const policy: NetPolicy = { blockPrivate: true, guardRenders: true, allowHosts: new Set([`localhost:${port}`]) };
    const guard = (await openRenderGuard(policy))!;
    cleanups.push(() => guard.close());
    expect((await tunnel(guard.server, `localhost:${port}`)).status).toBe('HTTP/1.1 200 Connection Established');
    // The same name on a port the policy does not name, an address in another
    // spelling, and the metadata address
    for (const target of [`localhost:${port + 1}`, `[::ffff:127.0.0.1]:${port}`, '169.254.169.254:80', '[fd00:ec2::254]:80', '10.0.0.1:443']) {
      expect((await tunnel(guard.server, target)).status, target).toBe('HTTP/1.1 403 Forbidden');
    }
    expect(guard.refusalOf('https://169.254.169.254:80/latest')).toEqual({ kind: 'private-address', host: '169.254.169.254', address: '169.254.169.254' });
    expect(guard.refusalOf('wss://10.0.0.1/')).toMatchObject({ kind: 'private-address' });
    expect(guard.refusalOf(`http://localhost:${port}/`)).toBeUndefined();
  });

  it('answers nothing that is not a proxy request', async () => {
    const guard = (await openRenderGuard({ blockPrivate: true, guardRenders: true, allowHosts: new Set() }))!;
    cleanups.push(() => guard.close());
    const { port } = new URL(guard.server);
    const answer = await new Promise<string>((done) => {
      let got = '';
      const socket = net.connect(Number(port), '127.0.0.1', () => socket.write('GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n'));
      socket.on('data', (chunk) => (got += chunk));
      socket.on('close', () => done(got));
      socket.on('error', () => {});
    });
    expect(answer).toBe('');
  });
});
