import { describe, expect, it } from 'vitest';
import { answerCounts } from '../audit/coverage-counts.js';
import type { CrawledPage } from '../crawler/index.js';
import { coverageLine } from '../reporters/coverage-line.js';
import { fourXxNon404Rule } from '../rules/technical/4xx-non-404.js';
import { categories } from '../categories/index.js';
import { RuleRunner } from '../audit/rule-runner.js';
import type { RuleSelection } from '../audit/rule-selection.js';
import { loadAllRules } from '../rules/loader.js';
import { getRulesByCategory } from '../rules/registry.js';
import { createTestContext } from '../testing/test-context.js';
import type { StoredAuditResult } from '../types.js';
import { isBotProtection } from './bot-protection.js';

const CHALLENGE = '<html><head><title>Just a moment...</title></head><body><script>(function(){window._cf_chl_opt = {cvId: "3"};})();</script></body></html>';
const BLOCKED = '<html><body><h1 data-translate="block_headline">Sorry, you have been blocked</h1></body></html>';
/** The site's own 403, on a host whose every page carries the service's script */
const OWN = '<html><head><title>Members only</title></head><body><p>Just a moment... sign in first.</p><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script></body></html>';

/** A script check that is the whole page */
const SCRIPT_CHECK = '<!DOCTYPE html><html><head></head><body><script>window.KPSDK={};KPSDK.now=Date.now;</script><script src="/a1b2/c3d4/ips.js"></script></body></html>';
/** The site's own page, which loads the same script */
const SCRIPT_ON_OWN = '<html><head><title>Bad request</title><script>window.KPSDK={};</script></head><body><h1>We do not know this filter</h1><script>window.KPSDK=window.KPSDK||{};</script></body></html>';
const PUZZLE = '<!DOCTYPE html><title>Checking your browser...</title><script src="/__challenge/probes.js"></script><script>window.HASHCASH_CONFIG={prefix:"0000"};</script><script src="/__challenge/challenge.js"></script>';
const EDGE_DENIED = '<HTML><HEAD><TITLE>Access Denied</TITLE></HEAD><BODY><H1>Access Denied</H1>You don\'t have permission<P>https&#58;&#47;&#47;errors&#46;edgesuite&#46;net&#47;18&#46;abc</BODY></HTML>';
const WAF = '<html><head><title></title><script>window.gokuProps = {"key":"k"};</script><script src="https://abc.token.awswaf.com/abc/def/challenge.js"></script></head><body></body></html>';
/** The service's script without the settings of a challenge: any page of the site may carry it */
const WAF_SCRIPT = '<html><head><title>Shop</title><script src="https://abc.token.awswaf.com/abc/def/challenge.js"></script></head><body><h1>Shop</h1></body></html>';

const at = (html: string, statusCode = 403, headers: Record<string, string> = {}) => createTestContext(html, { statusCode, headers });

describe('an answer of bot protection', () => {
  it('is known by the page or the header of the service, not by the status or the script it adds everywhere', () => {
    expect(isBotProtection(at(CHALLENGE))).toBe(true);
    expect(isBotProtection(at(BLOCKED))).toBe(true);
    expect(isBotProtection(at('', 403, { 'cf-mitigated': 'challenge' }))).toBe(true);
    expect(isBotProtection(at(OWN))).toBe(false);
    expect(isBotProtection(at(CHALLENGE, 200))).toBe(false);
  });

  it('is known on every status such a page comes with, and only by its signature', () => {
    for (const [html, status] of [[SCRIPT_CHECK, 400], [SCRIPT_CHECK, 429], [PUZZLE, 403], [EDGE_DENIED, 403], [WAF, 202], [WAF.replace('challenge.js', 'captcha.js'), 405]] as const) {
      expect(isBotProtection(at(html, status)), `${status}`).toBe(true);
    }
    expect(isBotProtection(at('', 202, { 'x-amzn-waf-action': 'challenge' }))).toBe(true);
    expect(isBotProtection(at(SCRIPT_ON_OWN, 400))).toBe(false);
    expect(isBotProtection(at(WAF_SCRIPT, 202))).toBe(false);
    expect(isBotProtection(at('<h1>Access Denied</h1><p>Members only</p>', 403))).toBe(false);
    expect(isBotProtection(at('<p>Accepted</p>', 202))).toBe(false);
    expect(isBotProtection(at(WAF, 200))).toBe(false);
  });

  it('that comes with 202 is not judged as a page of content', async () => {
    await loadAllRules();
    const options = { measureCwv: false, onCategoryStart() {}, onCategoryComplete() {}, onRuleComplete() {} };
    const category = categories.find(({ id }) => id === 'core')!;
    const runner = new RuleRunner({ categories: [category], enabledIn: getRulesByCategory, optionsFor: () => undefined } as unknown as RuleSelection, options);
    expect(await runner.runCategories(at(WAF, 202), { kind: 'all' })).toEqual([]);
    expect(await runner.runCategories(at(WAF_SCRIPT, 202), { kind: 'all' })).toHaveLength(1);
    expect(await fourXxNon404Rule.run(at(WAF, 202))).toMatchObject({ status: 'not-measured', details: { botProtection: true } });
    expect(await fourXxNon404Rule.run(at(WAF_SCRIPT, 202))).toMatchObject({ status: 'pass' });
    const counts = answerCounts([{ url: 'https://example.com/a', context: at(WAF, 202) } as CrawledPage]);
    expect(counts).toEqual({ botProtected: 1, botProtectedSample: ['https://example.com/a'] });
  });

  it('FIXED is known with 200 when the whole answer is a firewall refusal', async () => {
    const refusal = "<html><head><title>Request Rejected</title></head><body>The requested URL was rejected. Please consult with your administrator.<br><br>Your support ID is: 1234567890123456789<br><br><a href='javascript:history.back();'>[Go Back]</a></body></html>";
    expect(isBotProtection(at(refusal, 200))).toBe(true);
    // The address is refused to every visitor: the 403 stays a finding
    expect((await fourXxNon404Rule.run(at(refusal, 403))).status).toBe('fail');
    await loadAllRules();
    const options = { measureCwv: false, onCategoryStart() {}, onCategoryComplete() {}, onRuleComplete() {} };
    const runner = new RuleRunner({ categories: [categories.find(({ id }) => id === 'core')!], enabledIn: getRulesByCategory, optionsFor: () => undefined } as unknown as RuleSelection, options);
    expect(await runner.runCategories(at(refusal, 200), { kind: 'all' })).toEqual([]);
    expect(answerCounts([{ url: 'https://example.com/a', context: at(refusal, 200) } as CrawledPage])).toEqual({ botProtected: 1, botProtectedSample: ['https://example.com/a'] });
  });

  it('is not an article about such a refusal, nor another short page', () => {
    const sentence = 'The requested URL was rejected. Please consult with your administrator.';
    expect(isBotProtection(at(`<html><head><title>Request Rejected</title></head><body><h1>What it means</h1><p>${sentence}</p><p>Your support ID is: 123</p></body></html>`, 200))).toBe(false);
    expect(isBotProtection(at(`<html><head><title>Request Rejected</title></head><body>${sentence}</body></html>`, 200))).toBe(false);
    expect(isBotProtection(at('<html><head><title>Request Rejected</title></head><body>We could not take your request.</body></html>', 200))).toBe(false);
  });

  it('is told apart from a link written wrong, whose fix is the link', async () => {
    const wrong = createTestContext('<p>Forbidden</p>', { statusCode: 403, url: 'https://example.com/blog/%22https://example.com/offer' });
    const result = await fourXxNon404Rule.run(wrong);
    expect(result).toMatchObject({ status: 'fail', message: 'Page is forbidden (403 Forbidden)' });
    expect(result.details?.fix).toContain('correct the link that leads here first');
    expect((await fourXxNon404Rule.run(at(OWN))).details?.fix).not.toContain('link');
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
