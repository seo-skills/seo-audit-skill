import { describe, expect, it } from 'vitest';
import type { AuditContext } from '../../types.js';
import { parseSetCookie } from '../../crawler/cookies.js';
import { createTestContext } from '../../testing/test-context.js';
import '../loader.js';
import { getRuleById } from '../registry.js';

/** Text that only looks like a fault, each beside the closest real one */
const run = async (rule: string, html: string, extra: Partial<AuditContext> = {}) =>
  getRuleById(rule)!.run(createTestContext(html, { url: 'https://shop.dev/a', ...extra }));

// Put together here from parts, so no scanner takes a made-up key for a real one
const fake = (prefix: string, length: number, letters = 'FAKE0') => prefix + letters.repeat(length).slice(0, length);

describe('security-leaked-secrets', () => {
  const status = async (text: string) => (await run('security-leaked-secrets', `<script>var a = "${text}"</script>`)).status;
  const aws = fake('AKIA', 16);
  const hex = fake('', 32, 'fa0e');

  it('finds a key where one starts, not inside an embedded file or a class name', async () => {
    expect(await status(`data:font/woff2;base64,d09GMg${aws}AAAAB3Nza`)).toBe('pass');
    expect(await status(`d09GMg/${fake('AIza', 35)}/AAAAB3Nza`)).toBe('pass');
    expect(await status(`entry entry-key-${hex}`)).toBe('pass');
    expect(await status(`BAC${hex}`)).toBe('pass');
    for (const text of [aws, `AWSAccessKeyId=${aws}&Expires=1`, `X-Amz-Credential%3D${aws}%2F20260101`, `Credential=${aws}/20260101/eu`, `id:\\n${aws}`]) {
      expect(await status(text), text.replace(aws, 'KEY')).toBe('fail');
    }
    expect(await status(`api:key-${hex}`)).toBe('fail');
    expect(await status(`https://api.sms.dev/Accounts/AC${hex}/Messages`)).toBe('fail');
    expect(await status(`https://maps.dev/js?key=${fake('AIza', 35)}&v=3`)).toBe('warn');
  });

  it('asks for a key after the BEGIN line', async () => {
    const pem = (body: string, kind = '') => `-----BEGIN ${kind}PRIVATE KEY-----${body}-----END ${kind}PRIVATE KEY-----`;
    const line = fake('', 64);
    expect(await status(pem('\\n...\\n'))).toBe('pass');
    expect(await status(pem('\\n...\\n', 'RSA '))).toBe('pass');
    expect(await status(pem(`\\n${line}\\n${line}\\n`))).toBe('fail');
    expect(await status(pem(`\n${line}\n`, 'OPENSSH '))).toBe('fail');
    expect(await status(pem(`\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,00\n\n${line}\n`, 'RSA '))).toBe('fail');
  });

  it('knows the login of a manual', async () => {
    const login = (who: string, host: string, scheme = 'https') => `${scheme}://${who}@${host}`;
    expect(await status(login('ann:s3cret', 'proxy.corp.example.com'))).toBe('pass');
    expect(await status(login('username:password', 'my-project.dev'))).toBe('pass');
    expect(await status(login('user:pass', 'localhost', 'postgres'))).toBe('pass');
    expect(await status(login('ann:s3cret', 'files.shop.dev'))).toBe('fail');
    expect(await status(login('ann:s3cret', 'localhost', 'postgres'))).toBe('fail');
    expect(await status(login('ann:s3cret', 'notexample.com'))).toBe('fail');
  });

  it('warns of a payment test key and fails a live one', async () => {
    const test = fake('sk_te' + 'st_', 24);
    const result = await run('security-leaked-secrets', `<code>${test}</code>`);
    expect(result).toMatchObject({ status: 'warn', details: { testKeys: [{ type: 'Stripe Test Key' }] } });
    expect(result.message).toContain('No secret found, but 1 payment test key anyone can copy');
    expect(JSON.stringify(result)).not.toContain(test);
    expect(await status(fake('sk_li' + 've_', 24))).toBe('fail');
  });
});

describe('security-csp', () => {
  const page = (policy: string) => `<html><head><meta http-equiv="Content-Security-Policy" content="${policy}"></head><body></body></html>`;

  it('says that the policy is in a <meta> tag only', async () => {
    const result = await run('security-csp', page("default-src 'self'; frame-ancestors 'none'"));
    expect(result).toMatchObject({ status: 'warn', details: { metaDirectives: ['default-src'] } });
    expect(result.message).toContain('only in a <meta> tag');
    expect((await run('security-csp', '<p>x</p>')).message).toContain('header is missing');
    expect((await run('security-csp', '<body><p></p><meta http-equiv="Content-Security-Policy" content="default-src *"></body>')).message).toContain('header is missing');
  });

  it('names what the <meta> policy adds to the header', async () => {
    const headers = { 'content-security-policy': "frame-ancestors 'self'" };
    const result = await run('security-csp', page("default-src 'self'; img-src *"), { headers });
    expect(result.status).toBe('warn');
    expect(result.message).toContain("(the policy in the page's <meta> tag covers default-src, script-src, style-src, img-src)");
  });
});

describe('a header sent twice', () => {
  const frame = async (value: string) => run('security-x-frame-options', '', { headers: { 'x-frame-options': value } });

  it('is one X-Frame-Options value when both agree', async () => {
    expect(await frame('SAMEORIGIN, SAMEORIGIN')).toMatchObject({ status: 'pass', message: 'X-Frame-Options is set to SAMEORIGIN, in a header sent more than once' });
    expect((await frame('SAMEORIGIN')).message).toBe('X-Frame-Options is set to SAMEORIGIN');
    expect((await frame('DENY, SAMEORIGIN')).status).toBe('fail');
    expect((await frame('ALLOW-FROM https://a.dev')).status).toBe('warn');
    const headers = { 'x-frame-options': 'SAMEORIGIN, SAMEORIGIN', 'content-security-policy': "default-src 'self'" };
    expect((await run('security-csp', '', { headers })).status).toBe('pass');
  });

  it('is read as its first HSTS policy', async () => {
    const hsts = async (rule: string, value: string) => run(rule, '', { headers: { 'strict-transport-security': value } });
    const twice = await hsts('security-hsts-directives', 'max-age=31536000; preload, max-age=31536000');
    expect(twice).toMatchObject({ status: 'warn', details: { missingDirectives: ['includeSubDomains'], sentMoreThanOnce: true } });
    expect(twice.message).toBe('The HSTS header has no includeSubDomains; the header is sent more than once, and browsers read the first only');
    expect((await hsts('security-hsts-directives', 'max-age=31536000, max-age=31536000; includeSubDomains; preload')).status).toBe('warn');
    expect((await hsts('security-hsts-directives', 'max-age=31536000; includeSubDomains')).message).toBe('The HSTS header has no preload');
    expect(await hsts('security-hsts', 'max-age=0, max-age=31536000')).toMatchObject({ status: 'fail' });
    expect((await hsts('security-hsts', 'max-age="31536000", max-age=0')).details?.headerValue).toContain(',');
  });
});

describe('security-cookie-flags', () => {
  it('leaves out the cookies a response deletes', async () => {
    const cookies = (...headers: string[]) => ({ cookies: headers.map((header) => parseSetCookie(header)!), now: Date.parse('2026-06-01') });
    const gone = 'auth_pass=%20; expires=Sun, 01 Jun 2025 00:00:00 GMT; Max-Age=0; path=/';
    expect(await run('security-cookie-flags', '', cookies(gone, 'auth_old=x; expires=Sun, 01 Jun 2025 00:00:00 GMT'))).toMatchObject({
      status: 'pass',
      details: { deletedCookies: ['auth_pass', 'auth_old'] },
    });
    expect(await run('security-cookie-flags', '', cookies(gone, 'auth=x; path=/; Secure; SameSite=Lax'))).toMatchObject({
      status: 'fail',
      details: { missingHttpOnly: ['auth'], deletedCookies: ['auth_pass'] },
    });
  });
});

describe('security-obfuscated-script', () => {
  const words = Array.from({ length: 2000 }, (_, i) => String.fromCharCode(48 + ((i * i * 31 + i * 7) % 73))).join('').replace(/["\\\\`]/g, ' ');
  const packed = fake('', 240, 'aGVsbG8gd29ybGQ');

  it('reads scripts that run, and whole function names', async () => {
    const block = `{"name":"Karneval (1-piece) Medieval (2)","text":"${words}","image":"${packed}"}`;
    expect((await run('security-obfuscated-script', `<script type="application/json; format=x">${block}</script>`)).status).toBe('pass');
    expect((await run('security-obfuscated-script', `<script>var a=${block}</script>`)).status).toBe('pass');
    expect((await run('security-obfuscated-script', `<script>var a=${block};eval(atob(a.image))</script>`)).status).toBe('warn');
  });
});
