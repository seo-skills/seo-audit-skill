import { afterEach, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { loadRobotsSnapshot, type RobotsSnapshot } from '../../crawler/robots.js';
import { createTestContext } from '../../testing/test-context.js';
import { robotsTxtExistsRule } from './robots-txt-exists.js';
import { robotsTxtRedirectsRule } from './robots-txt-redirects.js';

const servers: http.Server[] = [];
afterEach(() => {
  while (servers.length) servers.pop()!.close();
});

/** Reads a robots.txt that redirects `hops` times before the file, or for ever, and counts the requests */
async function read(hops: number, status = 200): Promise<{ robots: RobotsSnapshot; requests: number }> {
  let requests = 0;
  const server = http.createServer((req, res) => {
    requests++;
    const step = Number(new URL(req.url!, 'http://x').searchParams.get('step') ?? 0);
    if (hops === Infinity) return void res.writeHead(302, { location: step === 0 ? '/robots.txt?step=1' : '/robots.txt' }).end();
    if (step < hops) return void res.writeHead(301, { location: `/robots.txt?step=${step + 1}` }).end();
    res.writeHead(status, { 'content-type': 'text/plain' }).end('User-agent: *\nDisallow: /private\n');
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const robots = await loadRobotsSnapshot(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  return { robots, requests };
}

const judge = async (robots: RobotsSnapshot) => {
  const context = createTestContext('<p>x</p>', { robotsTxt: robots });
  return { redirects: await robotsTxtRedirectsRule.run(context), exists: await robotsTxtExistsRule.run(context) };
};

describe('technical-robots-txt-redirects', () => {
  it('is advisory: it never moves a score', () => {
    expect(robotsTxtRedirectsRule.advisory).toBe(true);
  });

  it.each([0, 1, 5])('passes a file %i redirects away', async (hops) => {
    const { robots } = await read(hops);
    expect(robots).toMatchObject({ outcome: 'ok', status: 200 });
    expect(robots.redirects ?? 0).toBe(hops);
    expect((await judge(robots)).redirects.status).toBe('pass');
  });

  it('notes a file past the fifth redirect, and the scored rule still passes it', async () => {
    const { robots } = await read(6);
    const { redirects, exists } = await judge(robots);
    expect(redirects).toMatchObject({ status: 'warn', details: { redirects: 6, maxRedirects: 5 } });
    expect(exists.status).toBe('pass');
  });

  it.each([1, 6])('says that %i redirects end at a 404, where no rule goes unread', async (hops) => {
    const { robots } = await read(hops, 404);
    expect(robots).toMatchObject({ outcome: 'absent', status: 404, redirects: hops });
    const { redirects } = await judge(robots);
    expect(redirects).toMatchObject({ status: 'pass', details: { redirects: hops } });
    expect(redirects.message).toMatch(/ends at HTTP 404: there is no robots\.txt/);
  });

  it('says a missing file is not redirected when it is not', async () => {
    expect((await judge((await read(0, 404)).robots)).redirects.message).toBe('robots.txt is not redirected');
  });

  it('names a loop, asks for it once, and the scored rule still takes no reading', async () => {
    const { robots, requests } = await read(Infinity);
    expect(robots).toMatchObject({ outcome: 'error', status: null, problem: 'endless redirects' });
    // One fetch gives up after 20 redirects: a second one would double that
    expect(requests).toBeLessThanOrEqual(21);
    const { redirects, exists } = await judge(robots);
    expect(redirects.status).toBe('warn');
    expect(redirects.message).toContain('keeps redirecting');
    expect(redirects.message).not.toContain('temporary');
    expect(exists.status).toBe('not-measured');
    expect(exists.message).toContain('keeps redirecting');
  });

  it('takes no reading of a server error or no answer: those are other faults', async () => {
    const failed: RobotsSnapshot = { url: 'https://example.com/robots.txt', origin: 'https://example.com', outcome: 'error', status: 503, problem: 'HTTP 503' };
    expect((await judge(failed)).redirects.status).toBe('not-measured');
  });
});
