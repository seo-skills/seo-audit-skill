import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuditContext } from '../../types.js';
import { parseSetCookie } from '../../crawler/cookies.js';
import { createTestContext } from '../../testing/test-context.js';
import '../loader.js';
import { getRuleById } from '../registry.js';

/**
 * Headers and markup from sites the rules were not written against (ikea.com,
 * webtekno.com, css-tricks.com, quotes.toscrape.com, scrapeme.live),
 * shortened, each beside the closest real fault.
 */
afterEach(() => vi.unstubAllGlobals());

const run = async (rule: string, html: string, extra: Partial<AuditContext> = {}) =>
  getRuleById(rule)!.run(createTestContext(html, { url: 'https://example.com/a', ...extra }));

describe('security-cookie-flags', () => {
  const cookies = (...headers: string[]) => ({ cookies: headers.map((header) => parseSetCookie(header)!) });
  const XSRF = 'XSRF-TOKEN=eyJpdiI6; Path=/; Secure; SameSite=Lax';

  it('lets a double-submit token be read by script', async () => {
    const laravel = cookies(XSRF, 'laravel_session=eyJ; Path=/; Secure; HttpOnly; SameSite=Lax');
    expect((await run('security-cookie-flags', '', laravel)).status).toBe('pass');
    expect((await run('security-cookie-flags', '', cookies(XSRF.replace(' Secure;', '')))).status).toBe('warn');
  });

  it('still fails the session cookie beside it', async () => {
    const result = await run('security-cookie-flags', '', cookies(XSRF, 'laravel_session=eyJ; Path=/; Secure; SameSite=Lax'));
    expect(result).toMatchObject({ status: 'fail', details: { missingHttpOnly: ['laravel_session'] } });
  });
});

describe('security-leaked-secrets', () => {
  // Joined here, so no scanner takes a made-up key for a real one
  const mapsKey = ['AIza', 'SyA1234567890abcdefghijklmnopqrstuv'].join('');
  const clientId = ['123456789012-', 'abcdefghijklmnopqrstuvwxyz123456', '.apps.googleusercontent.com'].join('');

  it('passes a sign-in client ID, which belongs in the page', async () => {
    const result = await run('security-leaked-secrets', `<meta name="google-client-id" content="${clientId}">`);
    expect(result).toMatchObject({ status: 'pass', details: { publicIdentifiers: [clientId] } });
  });

  it('still fails the client secret', async () => {
    const secret = ['GOCSPX-', 'abcdefghijklmnopqrstuvwxyz12'].join('');
    const result = await run('security-leaked-secrets', `<script>var a = {"id":"${clientId}","secret":"${secret}"}</script>`);
    expect(result).toMatchObject({ status: 'fail', details: { byType: { 'Google OAuth Client Secret': 1 } } });
  });

  it('does not read an email link with https:// before it as a user name and password', async () => {
    for (const url of ['https://mailto:ann@example.com', 'http://tel:15550100@example.com']) {
      expect((await run('security-leaked-secrets', `<script>var a={"url":"${url}"}</script>`)).status).toBe('pass');
    }
    const login = ['https://', 'ann:s3cret', '@files.shop.dev'].join('');
    const result = await run('security-leaked-secrets', `<script>var a={"url":"${login}"}</script>`);
    expect(result).toMatchObject({ status: 'fail', details: { byType: { 'Basic Auth in URL': 1 } } });
  });

  it('asks to check a Maps key and does not call it a secret', async () => {
    const result = await run('security-leaked-secrets', `<script>window.config={"gmak":"${mapsKey}"}</script>`);
    expect(result.status).toBe('warn');
    expect(result.message).toContain('limit it to this website');
    expect(JSON.stringify(result)).not.toContain(mapsKey);
  });
});

describe('security-protocol-relative', () => {
  const hints = `<link rel='dns-prefetch' href='//c0.wp.com'><link rel="preconnect" href="//fonts.gstatic.com" crossorigin>`;

  it('leaves connection hints alone and still lists the files', async () => {
    expect((await run('security-protocol-relative', hints)).status).toBe('pass');
    const result = await run('security-protocol-relative', `${hints}<link rel="stylesheet" href="//cdn.example.net/a.css"><link rel="preload" href="//cdn.example.net/b.js">`);
    expect(result).toMatchObject({ status: 'warn', details: { count: 2 } });
  });
});

describe('security-sri', () => {
  it.each([
    ['https://c0.wp.com/c/7.2/wp-includes/js/dist/hooks.min.js', 'warn'],
    ['https://c0.wp.com/p/woocommerce/11.3.2/assets/js/js-cookie/js.cookie.min.js', 'warn'],
    ['https://c0.wp.com/other/app.js', 'pass'],
    ['https://i0.wp.com/c/7.2/app.js', 'pass'],
  ])('%s', async (src, status) => {
    expect((await run('security-sri', `<script src="${src}"></script>`)).status).toBe(status);
  });
});

describe('HSTS switched off', () => {
  const header = (value: string) => ({ headers: { 'strict-transport-security': value } });

  it('fails max-age=0 and reads no directives from it', async () => {
    const off = header('max-age=0; includeSubDomains; preload');
    const result = await run('security-hsts', '', off);
    expect(result.status).toBe('fail');
    expect(result.message).toContain('switched off');
    expect(await run('security-hsts-directives', '', off)).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
  });

  it('still calls a short lifetime short', async () => {
    expect((await run('security-hsts', '', header('max-age=300'))).status).toBe('warn');
    expect((await run('security-hsts-directives', '', header('max-age=300'))).status).toBe('warn');
  });
});

describe('security-csp', () => {
  it('says the policy is complete, not that it is strong', async () => {
    const headers = { 'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; frame-ancestors 'self'" };
    const result = await run('security-csp', '', { headers });
    expect(result.status).toBe('pass');
    expect(result.message).not.toContain('properly');
    expect((await run('security-csp-xss', '', { headers })).status).toBe('fail');
  });
});

describe('a policy with no word on scripts', () => {
  const csp = (value: string) => ({ headers: { 'content-security-policy': value } });

  it('is reported by security-csp and graded by nobody, as no policy is (kitapyurdu.com, unicef.org)', async () => {
    const framing = csp("frame-ancestors 'self' https://example.net");
    expect(await run('security-csp-xss', '', framing)).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    const listed = await run('security-csp', '', framing);
    expect(listed.status).toBe('warn');
    expect(listed.message).toContain('script-src');
  });

  it.each(["script-src 'unsafe-inline'", "default-src * 'unsafe-inline'", "script-src-elem 'unsafe-inline'"])('still fails %s', async (weak) => {
    expect((await run('security-csp-xss', '', csp(`frame-ancestors 'self'; ${weak}`))).status).toBe('fail');
  });
});

describe('security-https-redirect', () => {
  it('measures nothing where port 80 does not answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    expect(await run('security-https-redirect', '')).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  });
});
