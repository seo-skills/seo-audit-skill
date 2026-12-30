import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { coopRule } from './coop.js';
import { cspXssRule } from './csp-xss.js';
import { infoDisclosureRule } from './info-disclosure.js';
import { pasteBlockingRule } from './paste-blocking.js';
import { trustedTypesRule } from './trusted-types.js';
import { sriRule } from './sri.js';

const HTML = '<html><body><p>Fixture</p></body></html>';
const withHeaders = (headers: Record<string, string>) => createTestContext(HTML, { headers });

describe('security-coop', () => {
  it('warns when the header is absent', async () => {
    expect((await coopRule.run(withHeaders({}))).status).toBe('warn');
  });

  it('warns on unsafe-none, which is the default and isolates nothing', async () => {
    const result = await coopRule.run(withHeaders({ 'cross-origin-opener-policy': 'unsafe-none' }));
    expect(result.status).toBe('warn');
  });

  it('passes on same-origin', async () => {
    const result = await coopRule.run(withHeaders({ 'cross-origin-opener-policy': 'same-origin' }));
    expect(result.status).toBe('pass');
  });

  it('ignores a trailing reporting group', async () => {
    const result = await coopRule.run(
      withHeaders({ 'cross-origin-opener-policy': 'same-origin; report-to="coop"' })
    );
    expect(result.status).toBe('pass');
  });
});

describe('security-csp-xss', () => {
  it('does not double-penalise a missing CSP', async () => {
    // security-csp already reports absence; this rule must stay weightless.
    const result = await cspXssRule.run(withHeaders({}));
    expect(result.weight).toBe(0);
  });

  it("fails on 'unsafe-inline' with no nonce or hash", async () => {
    const result = await cspXssRule.run(
      withHeaders({ 'content-security-policy': "script-src 'self' 'unsafe-inline'" })
    );
    expect(result.status).toBe('fail');
  });

  it("accepts 'unsafe-inline' when a nonce makes it inert", async () => {
    const result = await cspXssRule.run(
      withHeaders({
        'content-security-policy':
          "script-src 'self' 'unsafe-inline' 'nonce-abc123'; object-src 'none'; base-uri 'none'",
      })
    );
    expect(result.status).toBe('pass');
  });

  it('fails on a wildcard script source', async () => {
    const result = await cspXssRule.run(withHeaders({ 'content-security-policy': 'script-src *' }));
    expect(result.status).toBe('fail');
  });

  it('warns on unsafe-eval in an otherwise sound policy', async () => {
    const result = await cspXssRule.run(
      withHeaders({
        'content-security-policy': "script-src 'self' 'unsafe-eval'; object-src 'none'; base-uri 'none'",
      })
    );
    expect(result.status).toBe('warn');
  });

  it('passes a tight policy', async () => {
    const result = await cspXssRule.run(
      withHeaders({
        'content-security-policy': "script-src 'self'; object-src 'none'; base-uri 'none'",
      })
    );
    expect(result.status).toBe('pass');
  });
});

describe('security-info-disclosure', () => {
  it('warns when x-powered-by is present', async () => {
    const result = await infoDisclosureRule.run(withHeaders({ 'x-powered-by': 'PHP/8.1.2' }));
    expect(result.status).toBe('warn');
  });

  it('accepts a Server header with no version', async () => {
    const result = await infoDisclosureRule.run(withHeaders({ server: 'nginx' }));
    expect(result.status).toBe('pass');
  });

  it('warns on a Server header carrying a version', async () => {
    const result = await infoDisclosureRule.run(withHeaders({ server: 'nginx/1.18.0' }));
    expect(result.status).toBe('warn');
  });
});

describe('security-paste-blocking', () => {
  it('fails when an input cancels paste', async () => {
    const ctx = createTestContext('<form><input type="text" onpaste="return false"></form>');
    expect((await pasteBlockingRule.run(ctx)).status).toBe('fail');
  });

  it('calls out password fields specifically', async () => {
    const ctx = createTestContext(
      '<form><input type="password" name="pw" onpaste="event.preventDefault()"></form>'
    );
    const result = await pasteBlockingRule.run(ctx);
    expect(result.message).toContain('password');
  });

  it('allows an onpaste handler that only observes', async () => {
    const ctx = createTestContext('<input type="text" onpaste="analytics.track(\'paste\')">');
    expect((await pasteBlockingRule.run(ctx)).status).toBe('pass');
  });

  it('passes a form with no paste handlers', async () => {
    const ctx = createTestContext('<form><input type="text" name="q"></form>');
    expect((await pasteBlockingRule.run(ctx)).status).toBe('pass');
  });
});

describe('security-trusted-types', () => {
  it('stays weightless when there is no CSP to harden', async () => {
    const result = await trustedTypesRule.run(withHeaders({}));
    expect(result.weight).toBe(0);
  });

  it('warns when a CSP omits Trusted Types', async () => {
    const result = await trustedTypesRule.run(
      withHeaders({ 'content-security-policy': "script-src 'self'" })
    );
    expect(result.status).toBe('warn');
  });

  it('passes when Trusted Types are required', async () => {
    const result = await trustedTypesRule.run(
      withHeaders({
        'content-security-policy': "script-src 'self'; require-trusted-types-for 'script'",
      })
    );
    expect(result.status).toBe('pass');
  });
});

describe('security-sri', () => {
  it('passes when every script is same-origin', async () => {
    const result = await sriRule.run(
      createTestContext('<html><body><script src="/app.js"></script></body></html>')
    );
    expect(result.status).toBe('pass');
  });

  const script = (src: string, extra = '') => createTestContext(`<html><body><script src="${src}"${extra}></script></body></html>`);

  it('warns on a CDN file pinned to an exact version with no integrity hash', async () => {
    const result = await sriRule.run(script('https://cdn.jsdelivr.net/npm/x@1.2.3/x.js'));
    expect(result.status).toBe('warn');
    expect(result.details?.assets).toEqual([{ url: 'https://cdn.jsdelivr.net/npm/x@1.2.3/x.js', kind: 'script' }]);
  });

  it.each([
    'https://cdn.jsdelivr.net/gh/user/repo@v1.2.3/dist/app.js',
    'https://unpkg.com/lib@1.2.3-beta.1/dist/lib.js',
    'https://cdnjs.cloudflare.com/ajax/libs/lodash.js/4.17.21/lodash.min.js',
    'https://ajax.googleapis.com/ajax/libs/jquery/3.7.1/jquery.min.js',
    'https://code.jquery.com/jquery-3.7.1.min.js',
  ])('treats %s as pinned', async (src) => {
    expect((await sriRule.run(script(src))).status).toBe('warn');
  });

  it.each([
    // A tag manager and analytics change by design: a hash would block them
    'https://www.googletagmanager.com/gtm.js?id=GTM-ABC123',
    'https://www.google-analytics.com/analytics.js',
    // A range or a tag resolves to whatever is newest
    'https://unpkg.com/react@18/umd/react.production.min.js',
    'https://unpkg.com/lib@^1/dist/lib.js',
    'https://cdn.jsdelivr.net/npm/x@latest/x.js',
    // Not a public CDN that serves fixed files
    'https://cdn.example/app.js',
    // jsDelivr builds these on request, and a rebuild need not give the same bytes
    'https://cdn.jsdelivr.net/npm/x@1.2.3/+esm',
    'https://cdn.jsdelivr.net/npm/x@1.2.3/dist/x.js/+esm',
    'https://cdn.jsdelivr.net/combine/npm/a@1.2.3/a.min.js,npm/b@2.0.0/b.min.js',
    'https://cdn.jsdelivr.net/npm/x@1.2.3',
    'https://cdn.jsdelivr.net/npm/@scope/x@1.2.3/',
    'https://cdn.jsdelivr.net/gh/user/repo@v1.2.3',
  ])('does not ask for a hash on %s, whose content can change', async (src) => {
    const result = await sriRule.run(script(src));
    expect(result.status).toBe('pass');
    expect(result.details?.notJudged).toBe(1);
  });

  it('passes when the pinned CDN file has an integrity hash', async () => {
    const result = await sriRule.run(script('https://cdn.jsdelivr.net/npm/x@1.2.3/x.js', ' integrity="sha384-abc"'));
    expect(result.status).toBe('pass');
  });

  it('judges a pinned stylesheet too', async () => {
    const html =
      '<html><head><link rel="stylesheet" href="https://stackpath.bootstrapcdn.com/bootstrap/4.5.2/css/bootstrap.min.css"></head></html>';
    const result = await sriRule.run(createTestContext(html));
    expect(result.status).toBe('warn');
  });
});
