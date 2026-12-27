/**
 * What a render under the network guard (`net/render-guard.ts`) reports of a
 * connection the guard did not open.
 */
import { describe, expect, it } from 'vitest';
import type { GuardRefusal } from '../net/render-guard.js';
import { DiagnosticsLog } from './capture.js';

const PRIVATE: GuardRefusal = { kind: 'private-address', host: '10.0.0.5', address: '10.0.0.5' };
const refusals: Record<string, GuardRefusal> = {
  '10.0.0.5': PRIVATE,
  'gone.example': { kind: 'unreachable', error: 'net::ERR_NAME_NOT_RESOLVED' },
};
const guarded = () => new DiagnosticsLog((url) => refusals[new URL(url).hostname]);
const script = (url: string) => ({ url, resourceType: 'script', method: 'GET' });
const NOT_REQUESTED = 'Not requested: 10.0.0.5 is at a private, loopback or link-local address (10.0.0.5)';

describe('a render under the guard', () => {
  it('keeps a request the policy refused apart from the failed ones, with its console line', () => {
    const log = guarded();
    log.requestFailed(script('http://10.0.0.5/admin.js'), 'net::ERR_EMPTY_RESPONSE');
    log.requestFailed(script('http://10.0.0.5/admin.js'), 'net::ERR_EMPTY_RESPONSE');
    log.consoleMessage('error', 'Failed to load resource: net::ERR_EMPTY_RESPONSE', { url: 'http://10.0.0.5/admin.js' });
    log.consoleMessage('error', "WebSocket connection to 'wss://10.0.0.5/live' failed: Establishing a tunnel via proxy server failed.", { url: 'https://site.example/' });
    expect(log.diagnostics).toEqual({
      pageErrors: [],
      consoleMessages: [],
      failedRequests: [],
      blockedRequests: [
        { ...script('http://10.0.0.5/admin.js'), failure: NOT_REQUESTED },
        { url: 'wss://10.0.0.5/live', resourceType: 'websocket', method: 'GET', failure: NOT_REQUESTED },
      ],
    });
  });

  it('names a host it could not reach as a browser connecting by itself does', () => {
    const log = guarded();
    log.requestFailed(script('https://gone.example/a.js'), 'net::ERR_TUNNEL_CONNECTION_FAILED');
    log.consoleMessage('error', 'Failed to load resource: net::ERR_TUNNEL_CONNECTION_FAILED', { url: 'https://gone.example/a.js' });
    log.consoleMessage('error', "WebSocket connection to 'wss://gone.example/live' failed: Establishing a tunnel via proxy server failed.", {});
    expect(log.diagnostics.failedRequests).toEqual([{ ...script('https://gone.example/a.js'), failure: 'net::ERR_NAME_NOT_RESOLVED' }]);
    expect(log.diagnostics.consoleMessages.map((one) => one.text)).toEqual([
      'Failed to load resource: net::ERR_NAME_NOT_RESOLVED',
      "WebSocket connection to 'wss://gone.example/live' failed: Error in connection establishment: net::ERR_NAME_NOT_RESOLVED",
    ]);
    expect(log.diagnostics.blockedRequests).toBeUndefined();
  });

  it('leaves alone what the guard had no part in: a failure after the connection, an error status, a page that says the same words', () => {
    const log = guarded();
    log.requestFailed(script('https://gone.example/b.js'), 'net::ERR_CERT_DATE_INVALID');
    log.requestFailed(script('https://fine.example/c.js'), 'net::ERR_EMPTY_RESPONSE');
    log.response(script('https://fine.example/d.js'), 404);
    log.consoleMessage('error', 'Failed to load resource: net::ERR_EMPTY_RESPONSE', { url: 'https://fine.example/c.js' });
    expect(log.diagnostics.failedRequests.map((one) => one.failure)).toEqual(['net::ERR_CERT_DATE_INVALID', 'net::ERR_EMPTY_RESPONSE', 'HTTP 404']);
    expect(log.diagnostics.consoleMessages).toHaveLength(1);
  });

  it('says a WebTransport session was not opened, which HTTP/3 through a proxy never is', () => {
    const log = guarded();
    log.consoleMessage('error', 'Failed to establish a connection to https://fine.example:4433/: net::ERR_TUNNEL_CONNECTION_FAILED.', {});
    expect(log.diagnostics.consoleMessages).toEqual([]);
    expect(log.diagnostics.blockedRequests).toEqual([
      { url: 'https://fine.example:4433/', resourceType: 'webtransport', method: 'CONNECT', failure: expect.stringContaining('WebTransport runs over HTTP/3') },
    ]);
  });

  it('changes nothing of a render without the guard', () => {
    const log = new DiagnosticsLog();
    log.requestFailed(script('http://10.0.0.5/admin.js'), 'net::ERR_EMPTY_RESPONSE');
    log.consoleMessage('error', 'Failed to establish a connection to https://fine.example:4433/: net::ERR_TUNNEL_CONNECTION_FAILED.', {});
    expect(log.diagnostics).toEqual({
      pageErrors: [],
      consoleMessages: [{ level: 'error', text: 'Failed to establish a connection to https://fine.example:4433/: net::ERR_TUNNEL_CONNECTION_FAILED.' }],
      failedRequests: [{ ...script('http://10.0.0.5/admin.js'), failure: 'net::ERR_EMPTY_RESPONSE' }],
    });
  });
});
