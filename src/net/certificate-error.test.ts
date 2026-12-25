/**
 * An expired certificate reads the same whichever way the run was started.
 * `net/tls.test.ts` covers the Auditor, which `seomator audit` runs.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as https from 'node:https';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import '../rules/loader.js';
import { crawlSite } from '../commands/crawl.js';
import { getDefaultConfig } from '../config/defaults.js';
import { AuditSession } from '../dashboard/audit-session.js';
import { createMcpServer } from '../mcp/server.js';
import { testCertificate } from './test-certificate.js';

vi.unmock('./tls.js');

const DAY = 86_400_000;
let server: https.Server;
let host: string;
let pages = 0;

beforeAll(async () => {
  const now = Date.now();
  server = https.createServer(testCertificate(now - 95 * DAY, now - 5.5 * DAY), (_req, res) => void (pages++, res.end()));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  expect(pages).toBe(0);
  server.closeAllConnections();
  server.close();
});

const expected = () => ({
  code: 'tls',
  message: expect.stringMatching(/^The certificate of 127\.0\.0\.1:\d+ \(issued by Test Authority\) expired on \d{4}-\d\d-\d\d, 5 days ago\. The site was not audited/),
  hint: expect.stringContaining('Renew the certificate'),
  details: { certificate: expect.objectContaining({ host, problem: 'expired', issuer: 'Test Authority, Test CA 1' }) },
});

describe('an expired certificate', () => {
  it('ends `seomator crawl` with the date', async () => {
    await expect(crawlSite(`https://${host}/`, getDefaultConfig(), 3)).rejects.toMatchObject(expected());
  });

  // The dashboard's run state and the desktop app's, which is the same session over IPC
  it.each([false, true])('is in the state of a dashboard or desktop run, with crawl %s', async (crawl) => {
    for (const source of ['dashboard', 'desktop'] as const) {
      const session = new AuditSession({ source });
      await expect(session.start({ url: `https://${host}/`, crawl, save: false })).rejects.toThrow('expired on');
      expect(session.getState()).toMatchObject({ status: 'error', error: expected() });
    }
  });

  it('is in what MCP answers', async () => {
    const mcp = createMcpServer({ allowPrivate: false, allowHosts: [host] });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverSide);
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(clientSide);
    const answer = (await client.callTool({ name: 'audit_url', arguments: { url: `https://${host}/`, waitS: 10 } })) as { content: Array<{ text: string }> };
    expect(JSON.parse(answer.content[0]!.text)).toMatchObject({ state: 'failed', error: expected() });
    await client.close();
  });
});
