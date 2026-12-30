/**
 * An audit behind a forward proxy: a local proxy counts what goes through it,
 * and the site's names (`*.test`) resolve nowhere but there.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import * as https from 'node:https';
import * as net from 'node:net';
import '../rules/loader.js';
import { Auditor, type AuditorOptions } from '../audit/auditor.js';
import { classifyError } from '../shared/classify-error.js';
import { crawlSite } from '../commands/crawl.js';
import { getDefaultConfig } from '../config/defaults.js';
import { closeBrowser, fetchPageWithPlaywright, initBrowser } from '../crawler/playwright-fetcher.js';
import { netFetch } from './fetch.js';
import { runWithNetPolicy, type NetPolicy } from './policy.js';
import { browserProxy, proxyFor, proxySettings } from './proxy.js';
import { testCertificate } from './test-certificate.js';
import { isTlsUnreadable, readCertificate } from './tls.js';
import { UrlService } from './url-service.js';

vi.unmock('./tls.js');

const VARIABLES = ['HTTP_PROXY', 'http_proxy', 'HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy', 'NO_PROXY', 'no_proxy'];
const cleanups: Array<() => unknown> = [];
beforeEach(() => {
  // Whatever the machine running the tests has set
  for (const name of VARIABLES) vi.stubEnv(name, undefined);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function listen(server: net.Server): Promise<number> {
  const sockets = new Set<net.Socket>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  cleanups.push(() => {
    for (const socket of sockets) socket.destroy();
    return new Promise((done) => server.close(done));
  });
  return (server.address() as net.AddressInfo).port;
}

/** A forward proxy that takes every `*.test` name to this machine */
async function forwardProxy(password?: string) {
  const seen = { connects: [] as string[], requests: [] as string[] };
  const allowed = (req: http.IncomingMessage) =>
    password === undefined || req.headers['proxy-authorization'] === `Basic ${Buffer.from(password).toString('base64')}`;
  const server = http.createServer((req, res) => {
    if (!allowed(req)) return void res.writeHead(407, { 'proxy-authenticate': 'Basic realm="proxy"' }).end();
    seen.requests.push(`${req.method} ${req.url}`);
    const url = new URL(req.url!);
    if (!url.hostname.endsWith('.test')) return void res.writeHead(502).end();
    const { 'proxy-authorization': _dropped, ...headers } = req.headers;
    const onward = http.request({ host: '127.0.0.1', port: url.port, path: url.pathname + url.search, method: req.method, headers }, (answer) => {
      res.writeHead(answer.statusCode!, answer.headers);
      answer.pipe(res);
    });
    onward.on('error', () => res.writeHead(502).end());
    onward.end();
  });
  server.on('connect', (req, socket: net.Socket, head) => {
    if (!allowed(req)) return void socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="proxy"\r\n\r\n');
    seen.connects.push(req.url!);
    const [host, port] = req.url!.split(':');
    if (!host!.endsWith('.test')) return void socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    const onward = net.connect(Number(port), '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) onward.write(head);
      onward.pipe(socket).pipe(onward);
    });
    onward.on('error', () => socket.destroy());
  });
  return { port: await listen(server), seen };
}

/** A small site: what it was asked, and with which Host */
async function site(secure = false) {
  const asked: string[] = [];
  const hosts = new Set<string | undefined>();
  const answer: http.RequestListener = (req, res) => {
    asked.push(`${req.method} ${req.url}`);
    hosts.add(req.headers.host);
    const base = `${secure ? 'https' : 'http'}://${req.headers.host}`;
    const pages: Record<string, [string, string]> = {
      '/': ['text/html', `<html lang="en"><head><title>A page</title></head><body><main><h1>A page</h1><a href="/about">About</a><a href="http://other.test:${req.headers.host?.split(':')[1]}/there">Elsewhere</a><img src="/a.png" alt="A" width="10" height="10"></main></body></html>`],
      '/about': ['text/html', '<html lang="en"><head><title>About</title></head><body><main><h1>About</h1></main></body></html>'],
      '/there': ['text/html', '<title>There</title>'],
      '/a.png': ['image/png', 'x'],
      '/robots.txt': ['text/plain', `User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n`],
      '/sitemap.xml': ['application/xml', `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${base}/</loc></url></urlset>`],
    };
    if (req.url === '/to-metadata') return void res.writeHead(302, { location: 'http://169.254.169.254/latest' }).end();
    const page = pages[req.url!];
    res.writeHead(page ? 200 : 404, { 'content-type': page?.[0] ?? 'text/plain' }).end(req.method === 'HEAD' ? undefined : (page?.[1] ?? ''));
  };
  const now = Date.now();
  const server = secure ? https.createServer(testCertificate(now - 864e5, now + 60 * 864e5, ['site.test']), answer) : http.createServer(answer);
  return { port: await listen(server), asked, hosts };
}

const useProxy = (port: number, credentials = '') => {
  vi.stubEnv('HTTPS_PROXY', `http://${credentials}127.0.0.1:${port}`);
  vi.stubEnv('HTTP_PROXY', `http://${credentials}127.0.0.1:${port}`);
};
const auditor = (options: Partial<AuditorOptions> = {}) =>
  new Auditor({ measureCwv: false, timeout: 5000, delayMs: 0, perHostDelayMs: 0, externalLinks: { cacheTtlDays: 0 }, ...options });
const GUARDED: NetPolicy = { blockPrivate: true, allowHosts: new Set() };
const text = async (url: string) => (await netFetch(url)).text();

describe('an audit with a proxy set', () => {
  it('asks for every page, file and link of an http site through it', async () => {
    const proxy = await forwardProxy();
    const { port, asked, hosts } = await site();
    useProxy(proxy.port);
    for (const run of [() => auditor().audit(`http://site.test:${port}/`), () => auditor().auditWithCrawl(`http://site.test:${port}/`, 5, 2)]) {
      asked.length = proxy.seen.requests.length = 0;
      const result = await run();
      expect(result.overallScore).toBeGreaterThan(0);
      // The site's names resolve only at the proxy, so nothing could reach it otherwise
      expect(proxy.seen.requests.length).toBe(asked.length);
      for (const path of ['/', '/robots.txt', '/sitemap.xml', '/about', '/a.png']) expect(proxy.seen.requests.join('\n')).toContain(`http://site.test:${port}${path}`);
      expect(proxy.seen.requests.join('\n')).toContain(`http://other.test:${port}/there`);
    }
    // The site's own name as Host, never the proxy's (`www.` is the audit's host check)
    expect([...hosts].sort()).toEqual([`other.test:${port}`, `site.test:${port}`, `www.site.test:${port}`]);
    expect(proxy.seen.connects).toEqual([]);
  });

  it('tunnels to an https site, the certificate reading included', async () => {
    vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0');
    const proxy = await forwardProxy();
    const { port, asked } = await site(true);
    useProxy(proxy.port);
    const result = await auditor().audit(`https://site.test:${port}/`);
    expect(asked).toContain('GET /');
    expect(new Set(proxy.seen.connects)).toEqual(new Set([`site.test:${port}`, `www.site.test:${port}`]));
    const expiry = result.categoryResults.flatMap((one) => one.results).find((one) => one.ruleId === 'security-ssl-expiry');
    expect(expiry?.details).toMatchObject({ host: `site.test:${port}` });

    const before = proxy.seen.connects.length;
    const reading = await readCertificate(`https://site.test:${port}/`, { timeoutMs: 5000 });
    expect(isTlsUnreadable(reading)).toBe(false);
    expect(reading).toMatchObject({ altNames: ['site.test'], untrusted: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
    expect(proxy.seen.connects.length).toBe(before + 1);
  });

  it('is what `seomator crawl` goes through too', async () => {
    const proxy = await forwardProxy();
    const { port } = await site();
    useProxy(proxy.port);
    const config = getDefaultConfig();
    config.crawler.delay_ms = config.crawler.per_host_delay_ms = 0;
    const { pages } = await crawlSite(`http://site.test:${port}/`, config, 5);
    expect(pages.map((page) => new URL(page.url).pathname).sort()).toEqual(['/', '/about']);
    expect(proxy.seen.requests.length).toBeGreaterThanOrEqual(3);
  });

  it('sends the user name and password the variable holds, and shows neither', async () => {
    const { port } = await site();
    const proxy = await forwardProxy('me:s3cret');
    useProxy(proxy.port, 'me:s3cret@');
    expect(await text(`http://site.test:${port}/about`)).toContain('About');
    vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0');
    const secure = await site(true);
    expect(await text(`https://site.test:${secure.port}/about`)).toContain('About');
    expect(isTlsUnreadable(await readCertificate(`https://site.test:${secure.port}/`, { timeoutMs: 5000 }))).toBe(false);

    useProxy(proxy.port, 'me:wr0ng@');
    const refused = classifyError(await text(`https://site.test:${secure.port}/`).catch((error: unknown) => error));
    expect(refused).toMatchObject({ code: 'unreachable', message: `The proxy 127.0.0.1:${proxy.port} asks for a user name and password (407)` });
    expect(JSON.stringify(refused) + refused.message + refused.hint).not.toContain('wr0ng');
  });
});

/** A SOCKS5 proxy that takes every name to this machine; with `login`, only for that user name and password */
async function socksProxy(login?: [string, string]) {
  const names: string[] = [];
  const port = await listen(
    net.createServer((client) => {
      const connect = (request: Buffer) => {
        const length = request[4]!;
        names.push(`${request.subarray(5, 5 + length)}:${request.readUInt16BE(5 + length)}`);
        const onward = net.connect(request.readUInt16BE(5 + length), '127.0.0.1', () => {
          client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
          onward.pipe(client).pipe(onward);
        });
        onward.on('error', () => client.destroy());
      };
      client.once('data', (greeting) => {
        if (!login) {
          client.write(Buffer.from([5, 0]));
          return client.once('data', connect);
        }
        // No method this proxy takes, unless the client offers user name and password (2)
        if (!greeting.subarray(2).includes(2)) return void client.end(Buffer.from([5, 0xff]));
        client.write(Buffer.from([5, 2]));
        client.once('data', (credentials) => {
          const user = credentials.subarray(2, 2 + credentials[1]!);
          const password = credentials.subarray(3 + user.length);
          const right = `${user}` === login[0] && `${password}` === login[1];
          client.write(Buffer.from([1, right ? 0 : 1]));
          if (right) client.once('data', connect);
        });
      });
    })
  );
  return { port, names };
}

describe('a SOCKS proxy', () => {
  it('carries requests and the certificate reading', async () => {
    const { port } = await site();
    const secure = await site(true);
    const socks = await socksProxy();
    vi.stubEnv('HTTPS_PROXY', `socks5://127.0.0.1:${socks.port}`);
    vi.stubEnv('HTTP_PROXY', `socks5://127.0.0.1:${socks.port}`);
    expect(await text(`http://site.test:${port}/about`)).toContain('About');
    expect(socks.names).toEqual([`site.test:${port}`]);
    expect(await readCertificate(`https://site.test:${secure.port}/`, { timeoutMs: 2000 })).toMatchObject({ altNames: ['site.test'], untrusted: expect.any(String) });
    expect(socks.names).toEqual([`site.test:${port}`, `site.test:${secure.port}`]);
  });

  it('is given the user name and password of its address, and says when they are wrong', async () => {
    const secure = await site(true);
    const socks = await socksProxy(['me', 's3cret']);
    vi.stubEnv('HTTPS_PROXY', `socks5://me:s3cret@127.0.0.1:${socks.port}`);
    expect(await readCertificate(`https://site.test:${secure.port}/`, { timeoutMs: 2000 })).toMatchObject({ altNames: ['site.test'] });
    vi.stubEnv('HTTPS_PROXY', `socks5://me:wr0ng@127.0.0.1:${socks.port}`);
    const refused = await readCertificate(`https://site.test:${secure.port}/`, { timeoutMs: 2000 });
    expect(refused).toMatchObject({ message: `The proxy 127.0.0.1:${socks.port} did not accept the user name and password` });
    expect(JSON.stringify(refused)).not.toContain('wr0ng');
  });
});

// Chrome, or Playwright's own Chromium: whichever a render would use here
const hasBrowser = await initBrowser().then(() => true, () => false);
await closeBrowser();

describe.skipIf(!hasBrowser)('a browser render', () => {
  it('loads the page and its files through the proxy, and this machine directly', async () => {
    const proxy = await forwardProxy('me:s3cret');
    const { port, asked } = await site();
    useProxy(proxy.port, 'me:s3cret@');
    cleanups.push(() => closeBrowser());
    const away = await fetchPageWithPlaywright(`http://site.test:${port}/`, 15_000);
    expect(away.html).toContain('A page');
    expect(proxy.seen.requests).toEqual(expect.arrayContaining([`GET http://site.test:${port}/`, `GET http://site.test:${port}/a.png`]));

    proxy.seen.requests.length = asked.length = 0;
    const here = await fetchPageWithPlaywright(`http://127.0.0.1:${port}/`, 15_000);
    expect(here.html).toContain('A page');
    expect(asked).toContain('GET /');
    expect(proxy.seen.requests.filter((one) => one.includes(`:${port}/`))).toEqual([]);
  }, 60_000);

  it('under the render guard asks the proxy from the guard, with its password, and never for a private address', async () => {
    const proxy = await forwardProxy('me:s3cret');
    const { port, asked } = await site();
    useProxy(proxy.port, 'me:s3cret@');
    cleanups.push(() => closeBrowser());
    const guarded: NetPolicy = { ...GUARDED, guardRenders: true };
    const away = await runWithNetPolicy(guarded, () => fetchPageWithPlaywright(`http://site.test:${port}/`, 15_000));
    expect(away.html).toContain('A page');
    expect(proxy.seen.requests).toEqual(expect.arrayContaining([`GET http://site.test:${port}/`, `GET http://site.test:${port}/a.png`]));

    // An address the policy refuses is not the proxy's to try
    proxy.seen.requests.length = asked.length = 0;
    const error = await runWithNetPolicy(guarded, () => fetchPageWithPlaywright(`http://10.0.0.1:${port}/`, 15_000)).catch((one: unknown) => one);
    expect(classifyError(error).code).toBe('private-address');
    // This machine is asked directly, where the policy lets the run reach it
    const here = await runWithNetPolicy({ ...guarded, allowHosts: new Set([`127.0.0.1:${port}`]) }, () => fetchPageWithPlaywright(`http://127.0.0.1:${port}/`, 15_000));
    expect(here.html).toContain('A page');
    expect(asked).toContain('GET /');
    // (Chrome asks for its own services through the proxy; nothing of the page's)
    expect([...proxy.seen.requests, ...proxy.seen.connects].filter((one) => one.includes(`:${port}`) || one.includes('10.0.0.1'))).toEqual([]);
  }, 60_000);

  it('under the render guard goes through a SOCKS proxy too', async () => {
    const { port } = await site();
    const socks = await socksProxy();
    vi.stubEnv('HTTP_PROXY', `socks5://127.0.0.1:${socks.port}`);
    cleanups.push(() => closeBrowser());
    const away = await runWithNetPolicy({ ...GUARDED, guardRenders: true }, () => fetchPageWithPlaywright(`http://site.test:${port}/`, 15_000));
    expect(away.html).toContain('A page');
    expect(socks.names).toContain(`site.test:${port}`);
  }, 60_000);
});

describe('what goes around the proxy', () => {
  it('asks a NO_PROXY host and this machine directly', async () => {
    const proxy = await forwardProxy();
    const { port, asked } = await site();
    useProxy(proxy.port);
    // Names that end at this machine never need NO_PROXY
    for (const host of ['127.0.0.1', 'localhost']) expect(await text(`http://${host}:${port}/about`)).toContain('About');
    // A name the run found to be this machine, such as one in /etc/hosts
    const pinned = { ...GUARDED, pinnedHosts: new Map([['shop.test', ['127.0.0.1']]]) };
    expect(await runWithNetPolicy(pinned, () => text(`http://shop.test:${port}/about`))).toContain('About');
    vi.stubEnv('NO_PROXY', 'shop.test');
    await expect(text(`http://www.shop.test:${port}/`)).rejects.toThrow('fetch failed');
    expect(asked).toHaveLength(3);
    expect(proxy.seen.requests).toEqual([]);
  });

  it('refuses a private address written in a URL, also at a redirect, and never asks the proxy for it', async () => {
    const proxy = await forwardProxy();
    const { port } = await site();
    useProxy(proxy.port);
    for (const url of ['http://169.254.169.254/latest', 'https://10.0.0.1/', `http://site.test:${port}/to-metadata`]) {
      const error = await runWithNetPolicy(GUARDED, () => netFetch(url)).catch((one: unknown) => one);
      expect(classifyError(error).code).toBe('private-address');
    }
    expect(await runWithNetPolicy(GUARDED, () => readCertificate('https://10.0.0.1/', { timeoutMs: 1000 }))).toMatchObject({ failure: 'private-address' });
    expect(proxy.seen.requests).toEqual([`GET http://site.test:${port}/to-metadata`]);
    expect(proxy.seen.connects).toEqual([]);
  });
});

describe('a proxy that does not answer', () => {
  it('is named as the failure, and calls no link broken', async () => {
    const gone = net.createServer();
    const port = await new Promise<number>((done) => gone.listen(0, '127.0.0.1', () => done((gone.address() as net.AddressInfo).port)));
    await new Promise((done) => gone.close(done));
    useProxy(port);
    for (const url of ['https://site.test/', 'http://site.test/']) {
      const error = classifyError(await auditor().audit(url).catch((one: unknown) => one));
      expect(error).toMatchObject({ code: 'unreachable', message: expect.stringContaining(`Could not connect to the proxy 127.0.0.1:${port}`) });
      expect(error.hint).toContain('NO_PROXY');
      expect(await new UrlService().status(url)).toMatchObject({ failure: 'network', verdict: 'unknown' });
    }
  });

  it('that refuses the site says so', async () => {
    const proxy = await forwardProxy();
    useProxy(proxy.port);
    const error = await netFetch('https://site.example/').catch((one: unknown) => one);
    expect(classifyError(error).message).toBe(`The proxy 127.0.0.1:${proxy.port} did not open a connection to site.example:443: it answered 403`);
  });
});

describe('the proxy variables', () => {
  const at = (url: string, env: Record<string, string>) => proxyFor(new URL(url), proxySettings(env))?.host ?? null;

  it('are read as curl and npm read them', () => {
    expect(proxySettings({})).toBeNull();
    expect(proxySettings({ HTTPS_PROXY: '' })).toBeNull();
    expect(at('https://a.com/', { HTTPS_PROXY: 'p:1' })).toBe('p:1');
    expect(at('http://a.com/', { HTTPS_PROXY: 'p:1' })).toBeNull();
    expect(at('https://a.com/', { HTTP_PROXY: 'http://p:1' })).toBe('p:1');
    expect(at('https://a.com/', { HTTPS_PROXY: 'p:1', https_proxy: 'q:2' })).toBe('q:2');
    expect(at('https://a.com/', { HTTPS_PROXY: 'p:1', NO_PROXY: '*' })).toBeNull();
  });

  it('take ALL_PROXY for what has no proxy of its own', () => {
    expect(at('https://a.com/', { ALL_PROXY: 'socks5://s:1080' })).toBe('s:1080');
    expect(at('http://a.com/', { ALL_PROXY: 'socks5://s:1080' })).toBe('s:1080');
    expect(at('http://a.com/', { all_proxy: 'q:2', ALL_PROXY: 's:1080' })).toBe('q:2');
    expect(at('https://a.com/', { ALL_PROXY: 's:1080', HTTPS_PROXY: 'p:1' })).toBe('p:1');
    expect(at('http://a.com/', { ALL_PROXY: 's:1080', HTTPS_PROXY: 'p:1' })).toBe('s:1080');
    expect(at('http://a.com/', { ALL_PROXY: 's:1080', HTTP_PROXY: 'q:2' })).toBe('q:2');
    // As curl: ALL_PROXY before another scheme's proxy
    expect(at('https://a.com/', { ALL_PROXY: 's:1080', HTTP_PROXY: 'q:2' })).toBe('s:1080');
    expect(at('https://a.com/', { ALL_PROXY: 's:1080', NO_PROXY: 'a.com' })).toBeNull();
    expect(() => proxySettings({ ALL_PROXY: 'ftp://me:s3cret@p' })).toThrow(expect.objectContaining({ code: 'config', message: expect.not.stringContaining('s3cret') }));
  });

  it.each([
    ['a.com', 'https://a.com/', true],
    ['a.com', 'https://www.a.com/', true],
    ['.a.com', 'https://a.com/', true],
    ['*.a.com', 'https://www.a.com/', true],
    ['a.com', 'https://nota.com/', false],
    ['a.com:8443', 'https://a.com/', false],
    ['a.com:8443', 'https://a.com:8443/', true],
    ['b.com, a.com', 'https://a.com/', true],
    ['b.com a.com:443', 'https://A.com/', true],
    ['10.1.2.3', 'https://10.1.2.3/', true],
    ['[fd00::1]:443', 'https://[fd00::1]/', true],
    ['fd00::1', 'https://[fd00::1]/', true],
    ['10.0.0.0/8', 'https://10.200.3.4/', true],
    ['10.0.0.0/8', 'https://11.0.0.1/', false],
    ['192.168.1.0/24', 'http://192.168.1.77:8080/', true],
    ['192.168.1.0/24', 'https://192.168.2.1/', false],
    ['172.16.0.0/12', 'https://172.31.255.255/', true],
    ['172.16.0.0/12', 'https://172.32.0.0/', false],
    ['10.1.2.3/32', 'https://10.1.2.3/', true],
    ['10.1.2.3/32', 'https://10.1.2.4/', false],
    ['0.0.0.0/0', 'https://8.8.8.8/', true],
    ['fd00::/8', 'https://[fd12:3456::1]/', true],
    ['fd00::/8', 'https://[fe80::1]/', false],
    ['2001:db8::/33', 'https://[2001:db8:7fff::1]/', true],
    ['2001:db8::/33', 'https://[2001:db8:8000::1]/', false],
    ['10.0.0.0/8', 'https://[::ffff:10.1.2.3]/', true],
    ['10.0.0.0/8', 'https://[fd00::1]/', false],
    ['fd00::/8', 'https://10.0.0.1/', false],
    // A range covers addresses as they are written: a name is not looked up
    ['10.0.0.0/8', 'https://a.com/', false],
    ['b.com, 10.0.0.0/8', 'https://10.9.9.9/', true],
    // Not a range: read as a host, which matches nothing here
    ['10.0.0.0/33', 'https://10.0.0.1/', false],
    ['10.0.0.0/', 'https://10.0.0.1/', false],
  ])('NO_PROXY=%s and %s: direct %s', (noProxy, url, direct) => {
    if (!URL.canParse(url)) return;
    expect(at(url, { HTTPS_PROXY: 'p:1', NO_PROXY: noProxy })).toBe(direct ? null : 'p:1');
  });

  it('refuse an address that is not one, without repeating it', () => {
    for (const HTTPS_PROXY of ['ftp://me:s3cret@p', 'http://']) {
      expect(() => proxySettings({ HTTPS_PROXY })).toThrow(expect.objectContaining({ code: 'config', message: expect.not.stringContaining('s3cret') }));
    }
  });

  it('reach the browser render', () => {
    const both = proxySettings({ HTTPS_PROXY: 'http://me:p%40ss@p:1', HTTP_PROXY: 'http://q:2', NO_PROXY: 'a.com:80,10.0.0.1' });
    expect(browserProxy('https://x.com/', both)).toMatchObject({ server: 'http://p:1', username: 'me', password: 'p@ss' });
    expect(browserProxy('http://x.com/', both)).toMatchObject({ server: 'http://q:2' });
    expect(browserProxy('http://x.com/', both)!.bypass.split(',')).toEqual(expect.arrayContaining(['localhost', 'a.com:80', '*.a.com:80', '10.0.0.1']));
    expect(browserProxy('http://x.com/', proxySettings({ HTTPS_PROXY: 'p:1' }))!.bypass).toContain('http://*');
    expect(browserProxy('https://x.com/', proxySettings({ ALL_PROXY: 'socks5://s:1080', NO_PROXY: '10.0.0.0/8, fd00::/8' }))).toMatchObject({
      server: 'socks5://s:1080',
      // Chromium's own notation for a range: no brackets
      bypass: expect.stringMatching(/(^|,)10\.0\.0\.0\/8,fd00::\/8(,|$)/),
    });
    expect(browserProxy('https://x.com/', null)).toBeUndefined();
  });
});
