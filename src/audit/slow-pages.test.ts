/** A page that came out slow while a crawl ran is timed once more when it is over */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { AuditContext, AuditResult, CoreWebVitals, RuleResult } from '../types.js';
import { createTestContext } from '../testing/test-context.js';
import { loadAllRules } from '../rules/loader.js';
import { getRuleById } from '../rules/registry.js';
import { UrlService } from '../net/url-service.js';
import { Auditor } from './auditor.js';
import { timeSlowPagesAgain } from './slow-pages.js';

let server: http.Server | undefined;
afterEach(async () => {
  server?.closeAllConnections();
  await new Promise((done) => (server ? server.close(done) : done(undefined)));
  server = undefined;
});

/** Serves with `answer`; says which paths were asked, and how */
async function serve(answer: (path: string, nth: number, res: http.ServerResponse) => void): Promise<{ base: string; asked: string[] }> {
  const asked: string[] = [];
  server = http.createServer((req, res) => {
    const path = req.url ?? '/';
    asked.push(path);
    answer(path, asked.filter((one) => one === path).length, res);
  });
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked };
}

const ok = (res: http.ServerResponse) => res.writeHead(200, { 'content-type': 'text/html' }).end('<p>x</p>');
const slowPage = (url: string, responseTime = 4287, cwv: CoreWebVitals = {}): AuditContext => createTestContext('<p>x</p>', { url, responseTime, cwv });
const every = { willRun: () => true };
const options = { signal: undefined, timeout: 5000 } as unknown as Parameters<typeof timeSlowPagesAgain>[3];
const run = (base: string, pages: AuditContext[]) => timeSlowPagesAgain({ urls: new UrlService({ siteUrl: base, backoffBaseMs: 1 }) }, pages, every, options);

describe('the second timing', () => {
  it('is made for slow pages alone, once each', async () => {
    const { base, asked } = await serve((_, __, res) => ok(res));
    const pages = [
      slowPage(`${base}/plain`),
      slowPage(`${base}/fast`, 300),
      slowPage(`${base}/render`, 900, { ttfb: 4000 }),
      // The run's own request disagrees already
      slowPage(`${base}/disagrees`, 200, { ttfb: 4000 }),
      { ...slowPage(`${base}/error`), statusCode: 500 },
    ];
    await run(base, pages);
    expect(asked).toEqual(['/plain', '/render']);
    expect(pages.map((page) => page.responseTimeAgain !== undefined)).toEqual([true, false, true, false, false]);
    expect(pages[0]!.responseTime).toBe(4287);
  });

  it('keeps the faster of two when the first is slow as well: the connection was still to be opened', async () => {
    const { base, asked } = await serve((_, nth, res) => void setTimeout(() => ok(res), nth === 1 ? 1000 : 0));
    const page = slowPage(`${base}/a`, 1200);
    await run(base, [page]);
    expect(asked).toEqual(['/a', '/a']);
    expect(page.responseTimeAgain).toBeLessThan(800);
  });

  it('stops at a host that refuses', async () => {
    const { base, asked } = await serve((_, __, res) => res.writeHead(403).end());
    const pages = [slowPage(`${base}/a`), slowPage(`${base}/b`)];
    await run(base, pages);
    expect(asked).toEqual(['/a']);
    expect(pages[0]!.responseTimeAgain).toBeUndefined();
  });

  it('marks what it did not reach when the line was slow, and not when the server was', async () => {
    const { base, asked } = await serve((path, _, res) => (path === '/cut' ? res.destroy() : path === '/no' ? void res.writeHead(403).end() : ok(res)));
    const mixed = [slowPage(`${base}/cut`), slowPage(`${base}/a`), slowPage(`${base}/no`), slowPage(`${base}/b`)];
    await run(base, mixed);
    expect(asked).toContain('/a');
    expect(asked).not.toContain('/b');
    expect(mixed.map((page) => page.responseTimeUnconfirmed)).toEqual([true, undefined, true, true]);
    const refused = [slowPage(`${base}/no`), slowPage(`${base}/b`)];
    await run(base, refused);
    expect(refused.map((page) => page.responseTimeUnconfirmed)).toEqual([undefined, undefined]);
  });

  it('leaves a site alone that is slow each time', async () => {
    const { base, asked } = await serve((_, __, res) => void setTimeout(() => ok(res), 1850));
    const pages = Array.from({ length: 8 }, (_, i) => slowPage(`${base}/${i}`));
    await run(base, pages);
    expect(new Set(asked).size).toBe(5);
    expect(asked).toHaveLength(10);
    // Both ends were slow: what one reading says of the others stands
    expect(pages.some((page) => page.responseTimeUnconfirmed)).toBe(false);
  }, 30_000);

  it('asks from both ends of the crawl, so a late page can say that the line was slow', async () => {
    const { base, asked } = await serve((path, _, res) => void setTimeout(() => ok(res), path === '/11' ? 0 : 850));
    const pages = Array.from({ length: 12 }, (_, i) => slowPage(`${base}/${i}`, 1200));
    await run(base, pages);
    // The first, the last, and five more that are slow again
    expect([...new Set(asked)]).toEqual(['/0', '/11', '/1', '/10', '/2', '/9', '/3']);
    expect(pages.filter((page) => page.responseTimeUnconfirmed).map((page) => new URL(page.url).pathname)).toEqual(['/4', '/5', '/6', '/7', '/8']);
  }, 30_000);

  it('asks for at most 100 pages', async () => {
    const { base, asked } = await serve((_, __, res) => ok(res));
    await run(base, Array.from({ length: 120 }, (_, i) => slowPage(`${base}/${i}`)));
    expect(asked).toHaveLength(100);
  });

  it('takes the turns of the crawl', async () => {
    const { base } = await serve((_, __, res) => ok(res));
    const urls = new UrlService({ siteUrl: base });
    const turns: string[] = [];
    urls.pace = { gapMs: () => 0, ready: async () => {}, pause: () => {}, answered: () => {}, turn: async (url) => (turns.push(url), true) };
    await timeSlowPagesAgain({ urls }, [slowPage(`${base}/a`), slowPage(`${base}/b`)], every, options);
    expect(turns).toEqual([`${base}/a`, `${base}/b`]);
  });
});

describe('what the rules say of the two readings', () => {
  const judge = async (id: string, responseTime: number, again: number | undefined, cwv: CoreWebVitals = {}): Promise<RuleResult> => {
    await loadAllRules();
    return getRuleById(id)!.run(createTestContext('<p>x</p>', { responseTime, cwv, ...(again !== undefined && { responseTimeAgain: again }) }));
  };

  it.each([
    ['perf-response-time', {}],
    ['technical-timeout', {}],
    ['cwv-ttfb', { ttfb: 4230 }],
  ])('%s is not judged when they disagree, and gives both', async (id, cwv) => {
    const result = await judge(id, 4287, 240, cwv);
    expect(result).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', details: { responseTimeMs: 4287, responseTimeAgainMs: 240 } });
    expect(result.message).toContain('4287ms');
    expect(result.message).toContain('240ms when asked again');
  });

  it('still fails a page that is slow both times, and one with a single reading', async () => {
    expect(await judge('perf-response-time', 4287, 3900)).toMatchObject({ status: 'fail', message: expect.stringContaining('3900ms') });
    expect(await judge('cwv-ttfb', 4287, 3900, { ttfb: 4230 })).toMatchObject({ status: 'fail', message: expect.stringContaining('3900ms') });
    expect(await judge('technical-timeout', 12_000, 11_000)).toMatchObject({ status: 'fail' });
    expect(await judge('technical-timeout', 12_000, 4000)).toMatchObject({ status: 'warn' });
    expect((await judge('perf-response-time', 4287, undefined)).status).toBe('fail');
    expect((await judge('cwv-ttfb', 4287, undefined, { ttfb: 4230 })).status).toBe('fail');
    expect((await judge('technical-timeout', 4287, undefined)).status).toBe('warn');
  });

  it('does not judge one reading that the others put in doubt', async () => {
    await loadAllRules();
    for (const id of ['perf-response-time', 'technical-timeout']) {
      const result = await getRuleById(id)!.run(createTestContext('<p>x</p>', { responseTime: 4287, responseTimeUnconfirmed: true }));
      expect(result, id).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    }
  });

  it('warns when the second is better and still not good', async () => {
    expect((await judge('perf-response-time', 4287, 1200)).status).toBe('warn');
    expect((await judge('cwv-ttfb', 4287, 1200, { ttfb: 4230 })).status).toBe('warn');
  });

  it('does not judge a paint that only the disputed wait made slow', async () => {
    expect((await judge('cwv-lcp', 4287, 240, { ttfb: 4230, lcp: 5000 })).status).toBe('not-measured');
    expect((await judge('cwv-lcp', 4287, 240, { ttfb: 4230, lcp: 9000 })).status).toBe('fail');
  });
});

describe('an audit of a server that was slow once', () => {
  const LINKS = '<html><head><title>Shop</title></head><body><a href="/once">One</a> <a href="/always">Two</a></body></html>';
  const statusOf = (result: AuditResult, url: string) =>
    result.categoryResults.flatMap((category) => category.results).find((one) => one.ruleId === 'perf-response-time' && one.details?.pageUrl === url);

  it('does not fail the page that recovered, and fails the one that did not', async () => {
    const { base } = await serve((path, nth, res) => {
      if (!['/', '/once', '/always'].includes(path)) return void res.writeHead(404).end();
      const send = () => void res.writeHead(200, { 'content-type': 'text/html' }).end(LINKS);
      setTimeout(send, path === '/always' || (path === '/once' && nth === 1) ? 2000 : 0);
    });
    const audit = new Auditor({ perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false }, enableRules: ['perf-response-time'], includePassed: true });
    const result = await audit.auditWithCrawl(`${base}/`, 10, 3);
    expect(statusOf(result, `${base}/once`)).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    expect(statusOf(result, `${base}/always`)?.status).toBe('fail');
    expect(statusOf(result, `${base}/`)?.status).toBe('pass');
  }, 30_000);
});
