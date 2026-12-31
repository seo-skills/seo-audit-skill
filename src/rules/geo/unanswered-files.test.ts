/**
 * A server that broke down, put the request off or gave no answer does not say
 * that a file is missing.
 */
import { describe, expect, it } from 'vitest';
import type { UrlInfo } from '../../net/url-service.js';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditContext, AuditRule } from '../../types.js';
import { robotsTxtExistsRule } from '../technical/robots-txt-exists.js';
import { agentsMdRule } from './agents-md.js';
import { aiBotAccessRule } from './ai-bot-access.js';
import { llmsTxtRule } from './llms-txt.js';
import { rslLicenseRule } from './rsl-license.js';
import { wellKnownAgentRule } from './well-known.js';

const SITE = 'https://shop.test/';
let urls: AuditContext['urls'];
/** Answers every address with a status, or as `own` says by its path; 0 is no answer. In place of the run's URL service, which waits before it asks a 429 again */
function serve(status: number, own: Record<string, number> = {}, body = 'no'): void {
  const get = async (url: string) => {
    const code = own[new URL(url).pathname] ?? status;
    return { url, status: code, headers: {}, contentType: 'text/plain', bytes: new TextEncoder().encode(body), finalUrl: url, ...(code === 0 && { failure: 'timeout' }) } as unknown as UrlInfo;
  };
  urls = { get, status: get, originUrl: (url: string) => url } as unknown as AuditContext['urls'];
}
const run = async (rule: AuditRule, html = '<p>Text</p>', extra: Partial<AuditContext> = {}) =>
  rule.run(createTestContext(html, { url: SITE, urls, ...extra }));

const UNKNOWN = { status: 'not-measured', reason: 'could-not-verify' };

describe.each([['geo-llms-txt', llmsTxtRule], ['geo-agents-md', agentsMdRule], ['geo-well-known', wellKnownAgentRule]] as const)('%s', (_, rule) => {
  it.each([502, 500, 429, 0])('FIXED is not known where the answer is %i', async (status) => {
    serve(status);
    expect(await run(rule)).toMatchObject(UNKNOWN);
  });

  it('is not known where the start page is refused as well', async () => {
    serve(403);
    expect(await run(rule)).toMatchObject(UNKNOWN);
  });

  it('still says that there is none after a 404, or a 403 of the file alone', async () => {
    serve(404);
    expect((await run(rule)).status).toBe('warn');
    serve(403, { '/': 200 });
    expect((await run(rule)).status).toBe('warn');
  });
});

describe('one path that did not say', () => {
  it('FIXED leaves the others without a verdict', async () => {
    serve(404, { '/docs/AGENTS.md': 503, '/.well-known/agent.json': 503 });
    expect(await run(agentsMdRule)).toMatchObject({ ...UNKNOWN, message: expect.stringContaining('/docs/AGENTS.md (HTTP 503)') });
    expect(await run(wellKnownAgentRule)).toMatchObject({ ...UNKNOWN, message: expect.stringContaining('/.well-known/agent.json (HTTP 503)') });
  });
});

describe('a file the site names itself', () => {
  const link = '<a href="/llms.txt">llms.txt</a>';
  const robots = { robotsTxtContent: 'License: https://shop.test/license.xml\n' };
  it('FIXED is not known after a server error', async () => {
    serve(502);
    expect(await run(llmsTxtRule, link)).toMatchObject(UNKNOWN);
    expect(await run(rslLicenseRule, link, robots)).toMatchObject(UNKNOWN);
  });
  it('still warns after a 404', async () => {
    serve(404);
    expect((await run(llmsTxtRule, link)).status).toBe('warn');
    expect((await run(rslLicenseRule, link, robots)).status).toBe('warn');
  });
});

describe('robots.txt', () => {
  it.each([503, 429, 0])('FIXED does not say that AI bots may come in where it answers %i', async (status) => {
    serve(status);
    expect(await run(aiBotAccessRule)).toMatchObject(UNKNOWN);
  });
  it('lets them in where there is none', async () => {
    serve(404);
    expect((await run(aiBotAccessRule)).status).toBe('pass');
  });
  it('FIXED is not known where this audit was put off or turned away', async () => {
    serve(429);
    expect(await run(robotsTxtExistsRule)).toMatchObject(UNKNOWN);
    serve(403);
    expect(await run(robotsTxtExistsRule)).toMatchObject(UNKNOWN);
    serve(403, { '/': 200 }, '<html><body><h1 data-translate="block_headline">Sorry, you have been blocked</h1></body></html>');
    expect(await run(robotsTxtExistsRule)).toMatchObject(UNKNOWN);
  });
  it('FIXED still fails with a server error, and does not call the file missing', async () => {
    serve(503);
    expect(await run(robotsTxtExistsRule)).toMatchObject({ status: 'fail', message: expect.stringContaining('whether the file is there is not known') });
  });
  it('still fails where there is none, or it alone is refused', async () => {
    serve(404);
    expect(await run(robotsTxtExistsRule)).toMatchObject({ status: 'fail', message: 'robots.txt returned HTTP 404 (expected 200)' });
    serve(403, { '/': 200 });
    expect((await run(robotsTxtExistsRule)).status).toBe('fail');
  });
});
