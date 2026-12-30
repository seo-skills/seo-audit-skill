import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AuditContext, AuditRule } from '../types.js';
import { isBlockedAddress } from '../net/address.js';
import { createTestContext } from '../testing/test-context.js';
import { isLoopbackHost } from './loopback.js';
import { localhostRule } from './links/localhost.js';
import { httpsDowngradeRule } from './links/https-downgrade.js';
import { httpsRule } from './security/https.js';
import { httpsRedirectRule } from './security/https-redirect.js';
import { hstsRule } from './security/hsts.js';
import { hstsDirectivesRule } from './security/hsts-directives.js';
import { sslExpiryRule } from './security/ssl-expiry.js';
import { sslProtocolRule } from './security/ssl-protocol.js';
import { passwordHttpRule } from './security/password-http.js';
import { formHttpsRule } from './security/form-https.js';
import { wwwRedirectRule } from './technical/www-redirect.js';
import { canonicalHttpMismatchRule } from './core/canonical-http-mismatch.js';
import { sitemapDomainRule } from './crawl/sitemap-domain.js';

const DEV = 'http://127.0.0.1:3000/a';
const link = (href: string) => ({ href, text: 'Roses', isInternal: true, isNoFollow: false });
const run = async (rule: AuditRule, url: string, html = '', more: Partial<AuditContext> = {}) =>
  rule.run(createTestContext(`<html><head></head><body>${html}</body></html>`, { url, ...more }));

describe('isLoopbackHost', () => {
  it.each(['localhost', 'LOCALHOST', 'app.localhost', '127.0.0.1', '127.8.8.8', '[::1]', '0.0.0.0', '[::ffff:7f00:1]'])('%s is this machine', (host) => {
    expect(isLoopbackHost(host)).toBe(true);
    if (/\d|::/.test(host)) expect(isBlockedAddress(host)).toBe(true);
  });
  it.each(['192.168.1.20', '10.0.0.1', '128.0.0.1', 'staging.example.com', 'localhost.example.com', 'mylocalhost', 'nas.local', '[::2]'])('%s is not', (host) =>
    expect(isLoopbackHost(host)).toBe(false)
  );
});

describe('a page audited on this machine', () => {
  const password = '<form action="http://127.0.0.1:3000/login" method="post"><input type="password"></form>';
  it.each<[AuditRule, string, Partial<AuditContext>?]>([
    [httpsRule, ''],
    [httpsRedirectRule, ''],
    [hstsRule, ''],
    [hstsDirectivesRule, ''],
    [sslExpiryRule, ''],
    [sslProtocolRule, ''],
    [passwordHttpRule, password],
    [formHttpsRule, password],
    [wwwRedirectRule, ''],
    [localhostRule, '<a href="/b">Roses</a>', { links: [link('http://127.0.0.1:3000/b'), link('http://localhost:3000/c')] }],
    [canonicalHttpMismatchRule, '<link rel="canonical" href="https://example.com/a">'],
    [sitemapDomainRule, '', { sitemapContent: '<urlset/>', sitemapUrls: ['https://example.com/', 'https://www.example.com/a'] }],
  ])('$id takes no reading, and says why', async (rule, html, more) => {
    const result = await run(rule, DEV, html, more);
    expect(result).toMatchObject({ status: 'not-measured', reason: 'not-applicable', weight: 0 });
    expect(result.message).toContain('The audited address, 127.0.0.1:3000, is on this computer, so ');
  });

  it('takes none over https either, but reads a Strict-Transport-Security header that is sent', async () => {
    const url = 'https://localhost:3000/';
    for (const rule of [httpsRule, httpsRedirectRule, hstsRule]) expect((await run(rule, url)).status).toBe('not-measured');
    expect((await run(hstsRule, url, '', { headers: { 'strict-transport-security': 'max-age=60' } })).status).toBe('warn');
  });

  it('is judged by where it was served from, after redirects', async () => {
    expect((await run(httpsRule, 'http://localhost/', '', { finalUrl: 'http://example.com/' })).status).toBe('fail');
  });

  it('still fails a link to another port of this machine', async () => {
    const result = await run(localhostRule, DEV, '<script src="http://localhost:5173/app.js"></script>', { links: [link('http://127.0.0.1:3000/b')] });
    expect(result).toMatchObject({ status: 'fail', details: { localhostCount: 1 } });
  });

  it('charges a downgrade to itself where it is found, since links-localhost does not', async () => {
    const result = await run(httpsDowngradeRule, 'https://localhost:3000/', '', { links: [link('http://localhost:3000/b')] });
    expect(result.status).toBe('warn');
  });

  it('still fails a form that posts to another http host, and a sitemap that names two', async () => {
    expect((await run(formHttpsRule, DEV, '<form action="http://example.com/x" method="post"></form>')).status).toBe('fail');
    const sitemapUrls = ['https://example.com/', 'https://other.example/a'];
    expect((await run(sitemapDomainRule, DEV, '', { sitemapContent: '<urlset/>', sitemapUrls })).status).toBe('fail');
  });
});

describe('other pages', () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  it.each(['http://localhost:3000/', 'http://127.0.0.1/', 'http://app.localhost/', '//localhost/x'])('fails a public page that links to %s', async (href) => {
    expect((await run(localhostRule, 'https://example.com/', `<a href="${href}">x</a>`)).status).toBe('fail');
  });

  it.each(['http://example.com/', 'http://192.168.1.20/', 'http://staging.example.com/', 'http://nas.local/'])('%s fails for HTTP as before', async (url) => {
    expect((await run(httpsRule, url)).status).toBe('fail');
    expect((await run(passwordHttpRule, url, '<input type="password">')).status).toBe('fail');
    expect((await run(formHttpsRule, url, `<form action="${url}x" method="post"></form>`)).status).toBe('fail');
    expect((await run(canonicalHttpMismatchRule, url, '<link rel="canonical" href="https://example.com/">')).status).toBe('fail');
  });

  it('sends a loopback server no request for its redirects', async () => {
    let asked = 0;
    server = createServer((_, res) => (asked++, res.end('ok')));
    await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
    await run(httpsRedirectRule, `http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    await run(wwwRedirectRule, `http://localhost:${(server.address() as AddressInfo).port}/`);
    expect(asked).toBe(0);
  });
});
