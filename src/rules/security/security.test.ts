import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { evaluateGate } from '../../scoring/gate.js';
import type { RuleResult } from '../../types.js';
import { hstsRule } from './hsts.js';
import { hstsDirectivesRule } from './hsts-directives.js';
import { xContentTypeRule } from './x-content-type.js';
import { xFrameRule } from './x-frame.js';
import { externalLinksSecurityRule } from './external-links.js';

/** The exit code of a run with one result and fail_ci on its rule */
function gateExit(result: RuleResult): number {
  const ruleId = result.ruleId;
  return evaluateGate(
    {
      url: 'https://example.com/',
      overallScore: 90,
      timestamp: '2026-12-09T00:00:00.000Z',
      crawledPages: 1,
      categoryResults: [
        {
          categoryId: 'security',
          score: 90,
          passCount: 0,
          warnCount: 0,
          failCount: 0,
          results: [{ ...result, details: { ...result.details, pageUrl: 'https://example.com/' } }],
        },
      ],
    },
    { failUnder: 70, overrides: { [ruleId]: { fail_ci: true } } }
  ).exitCode;
}

describe('security-hsts', () => {
  const page = (url: string, headers: Record<string, string> = {}) =>
    createTestContext('<html></html>', { url, headers });

  it('is not applicable on a page served over HTTP: security-https owns it', async () => {
    const result = await hstsRule.run(page('http://example.com/'));
    expect(result.status).toBe('not-measured');
    expect(result.reason).toBe('not-applicable');
    expect(gateExit(result)).toBe(0);
  });

  it('judges the URL that served the page, not the one requested', async () => {
    const result = await hstsRule.run({ ...page('http://example.com/'), finalUrl: 'https://example.com/' });
    expect(result.status).toBe('fail');
  });

  it('still fails a missing header and warns on a max-age under a year over HTTPS', async () => {
    expect((await hstsRule.run(page('https://example.com/'))).status).toBe('fail');
    const short = await hstsRule.run(page('https://example.com/', { 'strict-transport-security': 'max-age=86400' }));
    expect(short.status).toBe('warn');
    const year = await hstsRule.run(page('https://example.com/', { 'strict-transport-security': 'max-age=31536000' }));
    expect(year.status).toBe('pass');
  });
});

describe('security-hsts-directives (advisory)', () => {
  it('names security-https, not a missing header, on a page served over HTTP', async () => {
    const result = await hstsDirectivesRule.run(createTestContext('<p>x</p>', { url: 'http://example.com/' }));
    expect(result).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    expect(result.message).toContain('security-https');
  });

  const judge = (hsts?: string, url = 'https://example.com/') =>
    hstsDirectivesRule.run(createTestContext('<p>x</p>', { url, headers: hsts ? { 'strict-transport-security': hsts } : {} }));

  it('names the directives that are missing, and never scores them', async () => {
    expect(hstsDirectivesRule.advisory).toBe(true);
    expect(await judge('max-age=31536000; includeSubDomains; preload')).toMatchObject({ status: 'pass' });
    expect(await judge('max-age=31536000; IncludeSubDomains')).toMatchObject({ status: 'warn', details: { missingDirectives: ['preload'] } });
    expect(await judge('max-age=31536000')).toMatchObject({ status: 'warn', details: { missingDirectives: ['includeSubDomains', 'preload'] } });
  });

  it('leaves a missing header to security-hsts, and an HTTP page to security-https', async () => {
    expect(await judge()).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    expect(await judge('max-age=1', 'http://example.com/')).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
  });
});

describe('the HSTS verdicts security-ssl-expiry used to give', () => {
  // It read the header as a stand-in for the certificate until it read the certificate
  it.each([
    ['no header', undefined, 'fail'],
    ['no max-age', 'includeSubDomains', 'fail'],
    ['a max-age that is not a number', 'max-age=soon', 'fail'],
    ['a max-age under a day', 'max-age=3600', 'warn'],
    ['a max-age under a year', 'max-age=2592000', 'warn'],
    ['a year', 'max-age=31536000', 'pass'],
  ])('%s: security-hsts reports it', async (_name, hsts, verdict) => {
    const headers: Record<string, string> = hsts ? { 'strict-transport-security': hsts } : {};
    expect((await hstsRule.run(createTestContext('<p>x</p>', { headers }))).status).toBe(verdict);
  });
});

describe('security-x-content-type-options (advisory)', () => {
  it('reports a missing nosniff without moving the score', async () => {
    const result = await xContentTypeRule.run(createTestContext('<html></html>'));
    expect(result.status).toBe('fail');
    expect(xContentTypeRule.advisory).toBe(true);
  });
});

describe('security-x-frame-options (advisory)', () => {
  const run = (headers: Record<string, string>) => xFrameRule.run(createTestContext('<html></html>', { headers }));

  it('is advisory', () => {
    expect(xFrameRule.advisory).toBe(true);
  });

  it('fails frame-ancestors *, which lets any site frame the page', async () => {
    expect((await run({ 'content-security-policy': "default-src 'self'; frame-ancestors *" })).status).toBe('fail');
    expect((await run({ 'content-security-policy': 'frame-ancestors https:' })).status).toBe('fail');
  });

  it('fails a permissive frame-ancestors even with X-Frame-Options, which browsers then ignore', async () => {
    const result = await run({ 'content-security-policy': 'frame-ancestors *', 'x-frame-options': 'DENY' });
    expect(result.status).toBe('fail');
  });

  it('passes a frame-ancestors that restricts framing', async () => {
    for (const csp of ["frame-ancestors 'none'", "frame-ancestors 'self' https://partner.example", 'frame-ancestors *, frame-ancestors \'self\'']) {
      expect((await run({ 'content-security-policy': csp })).status, csp).toBe('pass');
    }
  });

  it('fails a wildcard host, which lets any site frame the page like *', async () => {
    for (const csp of ['frame-ancestors https://*', "frame-ancestors 'self' http://*:443", 'frame-ancestors *:*', 'frame-ancestors https://*/']) {
      expect((await run({ 'content-security-policy': csp })).status, csp).toBe('fail');
    }
    // A wildcard subdomain names one site
    expect((await run({ 'content-security-policy': 'frame-ancestors https://*.example.com' })).status).toBe('pass');
  });

  it('passes a restrictive frame-ancestors whatever X-Frame-Options says, since browsers then ignore it', async () => {
    for (const xfo of ['ALLOW-FROM https://partner.example', 'ALLOWALL', 'deny, sameorigin']) {
      const result = await run({ 'content-security-policy': "frame-ancestors 'self'", 'x-frame-options': xfo });
      expect(result.status, xfo).toBe('pass');
    }
    // Without frame-ancestors the header still counts
    expect((await run({ 'x-frame-options': 'ALLOW-FROM https://partner.example' })).status).toBe('warn');
    expect((await run({ 'x-frame-options': 'ALLOWALL' })).status).toBe('fail');
  });

  it('still judges X-Frame-Options on its own', async () => {
    expect((await run({ 'x-frame-options': 'SAMEORIGIN' })).status).toBe('pass');
    expect((await run({})).status).toBe('fail');
  });
});

describe('security-external-links (advisory)', () => {
  it('still lists target="_blank" links without noopener, without moving the score', async () => {
    const result = await externalLinksSecurityRule.run(
      createTestContext('<html><body><a href="https://other.example/" target="_blank">Other</a></body></html>')
    );
    expect(result.status).toBe('warn');
    expect(externalLinksSecurityRule.advisory).toBe(true);
  });

  it('names a link by what it shows, not by the HTML in its <noscript>', async () => {
    const link = (inner: string) => `<a href="https://other.example/" target="_blank">${inner}</a>`;
    const lazy = '<img src="data:image/gif;base64,R0" alt="Photo app"><noscript><img src="/icon.png" alt="Photo app"></noscript>';
    const result = await externalLinksSecurityRule.run(createTestContext(link(lazy) + link('Other') + link('<svg></svg>')));
    expect(result.details?.insecureLinks).toMatchObject([{ text: 'Photo app' }, { text: 'Other' }, { text: '[no text]' }]);
  });
});
