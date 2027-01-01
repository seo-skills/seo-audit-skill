import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { agentsMdRule } from './agents-md.js';
import { probeOnce } from './probe.js';

/** A server that answers a range with `ranged` and a plain request with `plain` */
function serve(ranged: [number, string, string], plain: [number, string, string] | Error) {
  const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
    const answer = new Headers(init?.headers).has('range') ? ranged : plain;
    if (answer instanceof Error) throw answer;
    const [status, type, body] = answer;
    return new Response(body, { status, headers: { 'content-type': type } });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const HTML = '<!doctype html><p>Not found</p>';
const ask = () => probeOnce(createTestContext(''), 'https://example.com/AGENTS.md');

describe('a range answered with 206', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('takes the status of the whole page when the part is HTML', async () => {
    const fetch = serve([206, 'text/html', HTML], [404, 'text/html', HTML]);
    expect((await ask())?.status).toBe(404);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((await agentsMdRule.run(createTestContext(''))).message).toBe('No AGENTS.md at the usual paths');
  });

  it('still finds an HTML page served in place of the file', async () => {
    serve([206, 'text/html', HTML], [200, 'text/html', HTML]);
    expect((await agentsMdRule.run(createTestContext(''))).message).toContain('returned an HTML document');
  });

  it('asks once when the part is the file, or the range is not honoured', async () => {
    const file = serve([206, 'text/markdown', '# Agents'], [404, 'text/html', HTML]);
    expect((await ask())?.status).toBe(200);
    expect(file).toHaveBeenCalledTimes(1);
    const whole = serve([200, 'text/html', HTML], [404, 'text/html', HTML]);
    expect((await ask())?.status).toBe(200);
    expect(whole).toHaveBeenCalledTimes(1);
  });

  it('does not know when the second request gets no answer', async () => {
    serve([206, 'text/html', HTML], new TypeError('fetch failed'));
    expect(await ask()).toBeNull();
    expect(await agentsMdRule.run(createTestContext(''))).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  });
});
