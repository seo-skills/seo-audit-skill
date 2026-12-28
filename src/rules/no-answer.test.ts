import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UrlInfo, UrlRequester } from '../types.js';
import { UrlService } from '../net/url-service.js';
import { createTestContext } from '../testing/test-context.js';
import './loader.js';
import { getRuleById } from './registry.js';

/**
 * A request of ours that gets no answer (a timeout, the run's time budget, a
 * host that asks us to slow down) says nothing about the site: every rule here
 * that asks the site something answers "not measured", and still reports a
 * real fault when there is an answer.
 */
afterEach(() => vi.unstubAllGlobals());

const RULES = [
  'technical-404-page',
  'security-https-redirect',
  'technical-www-redirect',
  'technical-robots-txt-exists',
  'technical-robots-txt-valid',
  'technical-sitemap-exists',
  'technical-sitemap-valid',
];

type Answer = Partial<UrlInfo> | Error;

/** A run's request service that gives `answer` for the URLs it names, a 404 for the rest */
function urls(answer: (url: string) => Answer | undefined): UrlRequester {
  const service = new UrlService({ siteUrl: 'https://example.com/' });
  const get = async (url: string): Promise<UrlInfo> => {
    const given = answer(url) ?? { status: 404 };
    if (given instanceof Error) throw given;
    return { url, status: 0, headers: {}, contentType: null, contentLength: null, finalUrl: url, verdict: 'unknown', ...given } as UrlInfo;
  };
  return Object.assign(service, { get, status: get, firstHop: get });
}

const run = (rule: string, answer: (url: string) => Answer | undefined) =>
  getRuleById(rule)!.run(createTestContext('<html></html>', { url: 'https://example.com/', urls: urls(answer) }));

describe('no answer to our own request', () => {
  const silences: Array<[string, Answer]> = [
    ['a timeout', { status: 0, failure: 'timeout' }],
    ['the time limit of the run', { status: 0, failure: 'time-limit' }],
    ['a request the budget cut short', new Error('Request abandoned by its caller')],
  ];
  it.each(RULES.flatMap((rule) => silences.map(([what, answer]) => [rule, what, answer] as const)))('%s: %s', async (rule, _what, answer) => {
    expect(await run(rule, () => answer)).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  });

  it.each(['technical-404-page', 'security-https-redirect', 'technical-www-redirect', 'technical-sitemap-exists'])('%s: HTTP 429', async (rule) => {
    const limited = (url: string) => (url.endsWith('/robots.txt') ? undefined : { status: 429 });
    expect(await run(rule, limited)).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  });
});

describe('an answer is still judged', () => {
  const text = (body: string) => ({ status: 200, bytes: new TextEncoder().encode(body) });

  it.each([
    ['technical-404-page', { status: 200 }, 'fail'],
    ['technical-404-page', { status: 500 }, 'warn'],
    ['security-https-redirect', { status: 200 }, 'fail'],
    ['technical-www-redirect', { status: 200 }, 'fail'],
    ['technical-robots-txt-exists', { status: 404 }, 'fail'],
    ['technical-robots-txt-exists', { status: 503 }, 'fail'],
    ['technical-robots-txt-valid', text('Disallow: /'), 'fail'],
    ['technical-sitemap-exists', { status: 404 }, 'fail'],
    ['technical-sitemap-valid', text('<pages></pages>'), 'fail'],
  ] as Array<[string, Answer, string]>)('%s: %o is a %s', async (rule, answer, status) => {
    expect((await run(rule, () => answer)).status).toBe(status);
  });

  it('a sitemap robots.txt names on a host that does not exist is a warning, one that timed out is not', async () => {
    const named = (failure: 'dns' | 'timeout') => (url: string) =>
      url.endsWith('/robots.txt') ? text('Sitemap: https://gone.example.com/s.xml') : url.includes('gone.') ? { status: 0, failure } : undefined;
    expect((await run('technical-sitemap-exists', named('dns'))).status).toBe('warn');
    expect((await run('technical-sitemap-exists', named('timeout'))).status).toBe('not-measured');
  });

  it('a named sitemap that is there and arrives damaged is a warning', async () => {
    const service = (head: number) => {
      const requester = urls((url) => (url.endsWith('/robots.txt') ? text('Sitemap: https://example.com/s.xml') : url.endsWith('/s.xml') ? { status: 0, failure: 'network' } : undefined));
      const status = async (url: string) => ({ url, status: head }) as UrlInfo;
      return Object.assign(requester, { status });
    };
    const judge = (head: number) => getRuleById('technical-sitemap-valid')!.run(createTestContext('', { url: 'https://example.com/', urls: service(head) }));
    expect((await judge(200)).status).toBe('warn');
    expect((await judge(0)).status).toBe('not-measured');
  });

  it('www. that does not exist passes; the page\'s own host falling silent is not measured', async () => {
    const dead = (host: string) => (url: string): Answer => (new URL(url).hostname === host ? { status: 0, failure: 'dns' } : { status: 200 });
    expect((await run('technical-www-redirect', dead('www.example.com'))).status).toBe('pass');
    expect((await run('technical-www-redirect', dead('example.com'))).status).toBe('not-measured');
  });
});
