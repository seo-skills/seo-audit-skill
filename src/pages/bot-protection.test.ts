import { describe, expect, it } from 'vitest';
import { answerCounts } from '../audit/coverage-counts.js';
import type { CrawledPage } from '../crawler/index.js';
import { coverageLine } from '../reporters/coverage-line.js';
import { fourXxNon404Rule } from '../rules/technical/4xx-non-404.js';
import { createTestContext } from '../testing/test-context.js';
import type { StoredAuditResult } from '../types.js';
import { isBotProtection } from './bot-protection.js';

const CHALLENGE = '<html><head><title>Just a moment...</title></head><body><script>(function(){window._cf_chl_opt = {cvId: "3"};})();</script></body></html>';
const BLOCKED = '<html><body><h1 data-translate="block_headline">Sorry, you have been blocked</h1></body></html>';
/** The site's own 403, on a host whose every page carries the service's script */
const OWN = '<html><head><title>Members only</title></head><body><p>Just a moment... sign in first.</p><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script></body></html>';

const at = (html: string, statusCode = 403, headers: Record<string, string> = {}) => createTestContext(html, { statusCode, headers });

describe('an answer of bot protection', () => {
  it('is known by the page or the header of the service, not by the status or the script it adds everywhere', () => {
    expect(isBotProtection(at(CHALLENGE))).toBe(true);
    expect(isBotProtection(at(BLOCKED))).toBe(true);
    expect(isBotProtection(at('', 403, { 'cf-mitigated': 'challenge' }))).toBe(true);
    expect(isBotProtection(at(OWN))).toBe(false);
    expect(isBotProtection(at(CHALLENGE, 200))).toBe(false);
  });

  it('is not called a page the site forbids; the site\'s own 403 still is', async () => {
    const stopped = await fourXxNon404Rule.run(at(BLOCKED));
    expect(stopped).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', details: { botProtection: true } });
    expect(stopped.message).toContain('Bot protection stopped this audit');
    expect(await fourXxNon404Rule.run(at(OWN))).toMatchObject({ status: 'fail', message: 'Page is forbidden (403 Forbidden)' });
  });

  it('is said in the coverage, apart from the other errors', () => {
    const page = (path: string, html: string, statusCode: number) =>
      ({ url: `https://example.com/${path}`, context: at(html, statusCode) }) as CrawledPage;
    const counts = answerCounts([page('', '<p>Hi</p>', 200), page('a', BLOCKED, 403), page('b', CHALLENGE, 403), page('c', OWN, 403)]);
    expect(counts).toMatchObject({ errorResponses: 3, botProtected: 2, botProtectedSample: ['https://example.com/a', 'https://example.com/b'] });
    const line = coverageLine({ coverage: { pages: [], detail: 'per-page', attempted: 4, measured: 4, ...counts } } as unknown as StoredAuditResult);
    expect(line).toContain('Bot protection: 2 URLs were answered by a protection page, so what the site serves there was not measured (https://example.com/a, https://example.com/b)');
  });
});
