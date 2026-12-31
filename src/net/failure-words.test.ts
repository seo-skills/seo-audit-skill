/**
 * What a reader is told when a request got no page. "terminated" stood for a
 * broken gzip body and for a connection cut half way alike, and "fetch
 * failed" for everything else.
 */
import { afterAll, describe, expect, it } from 'vitest';
import * as net from 'node:net';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { requestFailureWords } from './failure-words.js';
import { AuditError } from '../shared/errors.js';
import { classifyError } from '../shared/classify-error.js';
import { fetchPage } from '../crawler/fetcher.js';
import { Crawler } from '../crawler/crawler.js';
import { pageRecord } from '../site/page-record.js';

const servers: net.Server[] = [];
afterAll(() => servers.forEach((server) => server.close()));

/** A server that hands each connection to `reply` once a request came */
async function serve(reply: (socket: net.Socket, request: string) => void): Promise<string> {
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
    socket.once('data', (request) => reply(socket, request.toString()));
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}

const head = (...lines: string[]) => ['HTTP/1.1 200 OK', 'Content-Type: text/html', 'Connection: close', ...lines, '', ''].join('\r\n');
const failure = (url: string, timeout = 5000): Promise<unknown> => fetchPage(url, timeout, { trackRedirects: true }).then(() => null, (error: unknown) => error);

const brokenGzip = (socket: net.Socket) => socket.end(`${head('Content-Encoding: gzip', 'Content-Length: 15')}not gzip at all`);
const cutHalfWay = (socket: net.Socket) => {
  socket.write(`${head('Content-Length: 9999')}<html><title>Half`);
  setTimeout(() => socket.destroy(), 30);
};

describe('an answer that broke off', () => {
  it('says a compressed answer could not be unpacked', async () => {
    const error = await failure(await serve(brokenGzip));
    expect(requestFailureWords(error)).toBe(
      'The compressed answer could not be unpacked: it is damaged, or not compressed the way its Content-Encoding header says (Z_DATA_ERROR)'
    );
    expect(classifyError(error)).toMatchObject({ code: 'unknown', message: requestFailureWords(error), hint: expect.stringContaining('Content-Encoding') });
  });

  it('says a connection closed half way, with how much had arrived', async () => {
    const error = await failure(await serve(cutHalfWay));
    expect(requestFailureWords(error)).toMatch(/^The connection closed before the whole answer arrived: 17 of 9,999 bytes arrived \(UND_ERR_\w+\)$/);
    expect(classifyError(error)).toMatchObject({ code: 'unreachable', message: requestFailureWords(error) });
  });

  it('promises no size when the answer stated none, or states its packed one', async () => {
    const chunked = await serve((socket) => {
      socket.write(`${head('Transfer-Encoding: chunked')}3\r\nabc\r\n`);
      setTimeout(() => socket.destroy(), 30);
    });
    expect(requestFailureWords(await failure(chunked))).toMatch(/^The connection closed before the whole answer arrived: 3 bytes arrived( \(\w+\))?$/);
    const packed = gzipSync('words '.repeat(50_000));
    const gzipped = await serve((socket) => {
      socket.write(head('Content-Encoding: gzip', `Content-Length: ${packed.length}`));
      socket.write(packed.subarray(0, packed.length - 30));
      setTimeout(() => socket.destroy(), 30);
    });
    expect(requestFailureWords(await failure(gzipped))).toMatch(/^The connection closed before the whole answer arrived: [\d,]+ bytes arrived/);
  });

  it('still calls a timeout a timeout, before and inside the body', async () => {
    const silent = await serve(() => {});
    const stalled = await serve((socket) => socket.write(`${head('Content-Length: 9999')}<html>`));
    for (const url of [silent, stalled]) {
      const error = await failure(url, 150);
      expect(error).toBeInstanceOf(AuditError);
      expect(error).toMatchObject({ code: 'timeout', message: `${url} did not respond within 150 ms` });
      expect(requestFailureWords(error)).toBe(`${url} did not respond within 150 ms`);
    }
  });
});

describe('a request that got no answer', () => {
  it.each([
    ['closed', (socket: net.Socket) => socket.end(), 'The server closed the connection without answering (UND_ERR_SOCKET)'],
    ['reset', (socket: net.Socket) => socket.resetAndDestroy(), 'The server closed the connection without answering (ECONNRESET)'],
    ['no HTTP', (socket: net.Socket) => socket.end('hello\r\n\r\n'), 'The server sent an answer that is not HTTP'],
  ])('%s', async (_name, reply, words) => {
    expect(requestFailureWords(await failure(await serve(reply)))).toBe(words);
  });

  it('refused, and a server that speaks no HTTPS', async () => {
    const url = await serve((socket) => socket.end('hello\r\n'));
    expect(requestFailureWords(await failure(url.replace('http:', 'https:')))).toBe('The server does not speak HTTPS on that port (ERR_SSL_WRONG_VERSION_NUMBER)');
    // One reason: no certificate was seen, so the advice speaks of none
    expect(classifyError(await failure(url.replace('http:', 'https:')))).toMatchObject({ code: 'tls', hint: 'If the site is served without HTTPS, audit its http:// address.' });
    const closed = servers.at(-1)!;
    const { port } = closed.address() as AddressInfo;
    await new Promise((done) => closed.close(done));
    expect(requestFailureWords(await failure(`http://127.0.0.1:${port}/`))).toBe(`Nothing accepts connections at 127.0.0.1:${port}: the connection was refused (ECONNREFUSED)`);
  });

  it.each([
    [{ code: 'ENOTFOUND', hostname: 'shop.test' }, 'The host name shop.test could not be found: it has no DNS record (ENOTFOUND)'],
    [{ code: 'EAI_AGAIN' }, 'The host name could not be looked up: the DNS server did not answer (EAI_AGAIN)'],
    [{ code: 'UND_ERR_CONNECT_TIMEOUT' }, 'The server did not accept a connection in time (UND_ERR_CONNECT_TIMEOUT)'],
    [{ code: 'UND_ERR_HEADERS_TIMEOUT' }, 'The server accepted the connection and did not answer in time (UND_ERR_HEADERS_TIMEOUT)'],
    [{ code: 'EHOSTUNREACH', address: '10.0.0.9', port: 80 }, 'The network has no way to reach the server at 10.0.0.9:80 (EHOSTUNREACH)'],
    [{ code: 'CERT_HAS_EXPIRED' }, "The site's HTTPS certificate has expired (CERT_HAS_EXPIRED)"],
    [{ code: 'ERR_TLS_CERT_ALTNAME_INVALID' }, "The site's HTTPS certificate is for another host name (ERR_TLS_CERT_ALTNAME_INVALID)"],
    [{ code: 'CERT_SIGNATURE_FAILURE' }, "The site's HTTPS certificate was rejected (CERT_SIGNATURE_FAILURE)"],
    [{ errors: [{ code: 'ECONNREFUSED', address: '::1', port: 81 }], code: 'ECONNREFUSED' }, 'Nothing accepts connections at [::1]:81: the connection was refused (ECONNREFUSED)'],
    [{ message: 'something new' }, 'The request failed: something new'],
  ])('%j', (cause, words) => {
    const { message = 'raw', ...rest } = cause as { message?: string };
    expect(requestFailureWords(new TypeError('fetch failed', { cause: Object.assign(new Error(message), rest) }))).toBe(words);
  });

  it('keeps a message that is not the platform\'s', () => {
    expect(requestFailureWords(new Error('Response body exceeds 10 MB'))).toBe('Response body exceeds 10 MB');
  });
});

describe('a page of a crawl that broke off', () => {
  it('is stored with the sentence, each problem its own', async () => {
    const base = await serve((socket, request) => {
      if (request.startsWith('GET /gzip ')) return brokenGzip(socket);
      if (request.startsWith('GET /half ')) return cutHalfWay(socket);
      socket.end(`${head()}<html><body><a href="/gzip">g</a><a href="/half">h</a></body></html>`);
    });
    const pages = await new Crawler({ maxPages: 5, respectRobots: false }).crawl(base);
    const errors = pages.slice(1).map((page, at) => pageRecord(page, at + 1)).map(({ state, error }) => ({ state, error }));
    expect(errors).toHaveLength(2);
    expect(errors).toContainEqual({ state: 'error', error: expect.stringMatching(/^The compressed answer could not be unpacked/) });
    expect(errors).toContainEqual({ state: 'error', error: expect.stringMatching(/^The connection closed .* 17 of 9,999 bytes arrived/) });
  });
});
