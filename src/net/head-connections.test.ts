/** Link checks are HEADs: they share connections, and a server that breaks a shared one is still read right. */
import * as net from 'node:net';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { hostPortKey, runWithNetPolicy } from './policy.js';
import { UrlService } from './url-service.js';

const servers: net.Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

async function listen(server: net.Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}

const audited = <T>(site: string, fn: (urls: UrlService) => Promise<T>): Promise<T> => {
  const { hostname, port } = new URL(site);
  return runWithNetPolicy({ blockPrivate: true, allowHosts: new Set([hostPortKey(hostname, port)]) }, () => fn(new UrlService({ siteUrl: site, timeoutMs: 2_000 })));
};

describe('link checks', () => {
  it('reuse a connection instead of opening one for each HEAD', async () => {
    let connections = 0;
    const server = http.createServer((_req, res) => void res.writeHead(200, { 'content-length': '3' }).end('abc'));
    server.on('connection', () => connections++);
    const site = await listen(server);
    await audited(site, async (urls) => {
      const answers = await Promise.all(Array.from({ length: 40 }, (_, i) => urls.status(`${site}p${i}`)));
      expect(answers.every((info) => info.status === 200)).toBe(true);
      // The requests after them do too: the pool is not torn down by the HEADs
      await Promise.all(Array.from({ length: 20 }, (_, i) => urls.get(`${site}p${i}`, { method: 'GET', needBytes: 'all' })));
    });
    expect(connections).toBeLessThanOrEqual(10);
  });

  it('read a server right that sends a body with its answer to a HEAD', async () => {
    const seen: string[] = [];
    const server = net.createServer((socket) => {
      socket.on('error', () => {});
      socket.on('data', (data) => {
        const [method, path] = data.toString().split(' ');
        seen.push(`${method} ${path}`);
        const gone = path!.startsWith('/gone');
        const body = 'not found?';
        socket.write(`HTTP/1.1 ${gone ? '404 Not Found' : '200 OK'}\r\nConnection: keep-alive\r\nContent-Length: ${body.length}\r\n\r\n`);
        // Late, so that it lands on whatever is asked next
        if (method === 'GET') socket.write(body);
        else setTimeout(() => socket.writable && socket.write(body), 5);
      });
    });
    const site = await listen(server);
    const paths = Array.from({ length: 12 }, (_, i) => (i % 3 === 0 ? `gone${i}` : `ok${i}`));
    const answers = await audited(site, (urls) => Promise.all(paths.map((path) => urls.status(site + path))));
    expect(answers.map((info) => info.status)).toEqual(paths.map((path) => (path.startsWith('gone') ? 404 : 200)));
    // Once per host, a request is sent again; not for each link
    expect(seen.length).toBeLessThanOrEqual(12 + 4 + 4);
  });

  it('read a server right that closes the connection it said it keeps', async () => {
    const server = net.createServer((socket) => {
      let answered = false;
      socket.on('error', () => {});
      socket.on('data', () => {
        if (answered) return void socket.destroy();
        answered = true;
        socket.write('HTTP/1.1 200 OK\r\nConnection: keep-alive\r\nContent-Length: 0\r\n\r\n');
      });
    });
    const site = await listen(server);
    const answers = await audited(site, (urls) => Promise.all(Array.from({ length: 10 }, (_, i) => urls.status(`${site}p${i}`))));
    expect(answers.map((info) => info.status)).toEqual(Array(10).fill(200));
  });
});
