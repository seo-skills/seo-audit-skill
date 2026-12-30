/** A page with a long policy and preload header is read as a browser reads it. */
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { netFetch } from './fetch.js';
import { hostPortKey, runWithNetPolicy } from './policy.js';

let site = '';
const server = http.createServer((_req, res) => void res.writeHead(200, { link: `<https://cdn.test/${'a'.repeat(60 * 1024)}>; rel=preload` }).end('ok'));
beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => void server.close());

describe('response headers over 16 KB', () => {
  it.each([true, false])('are read (private addresses blocked: %s)', async (blockPrivate) => {
    const { hostname, port } = new URL(site);
    const response = await runWithNetPolicy({ blockPrivate, allowHosts: new Set([hostPortKey(hostname, port)]) }, () => netFetch(site));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('ok');
  });
});
