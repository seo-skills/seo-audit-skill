import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { unverifiedReason } from '../site/external-links.js';
import { UrlService } from './url-service.js';

let server: Server;
let origin: string;
beforeAll(async () => {
  server = createServer((_, res) => res.writeHead(301, { location: '/' }).end());
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => new Promise((closed) => server.close(closed)));

it('a URL that redirects to itself is not verified, and says why', async () => {
  const info = await new UrlService().status(origin);
  expect(info).toMatchObject({ status: 0, verdict: 'unknown', failure: 'redirect-loop' });
  expect(unverifiedReason(info)).toBe('redirects without end');
});
