/**
 * Security rules held to what a browser does with the page: which header value
 * it reads, which address it submits to, which image it blocks, and what an
 * ordinary script or sign-in link looks like.
 */
import { describe, expect, it } from 'vitest';
import type { AuditContext } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { brandImpersonationRule } from './brand-impersonation.js';
import { cspXssRule } from './csp-xss.js';
import { formHttpsRule } from './form-https.js';
import { mixedContentRule } from './mixed-content.js';
import { obfuscatedScriptRule } from './obfuscated-script.js';
import { xContentTypeRule } from './x-content-type.js';

const page = (body: string, more: Partial<AuditContext> = {}) =>
  createTestContext(`<html><head></head><body>${body}</body></html>`, { url: 'https://www.example.com/', ...more });

describe('security-obfuscated-script', () => {
  /** A readable script, long and varied enough to pass the length and entropy limits */
  const READABLE = Array.from({ length: 60 }, (_, n) => `var w${n}=document.querySelector("#Widget-${n}"),k${n}=w${n}&&w${n}.dataset.Key||{x:${n * 7},Y:"${n}%"};`).join('\n');
  const BASE64 = Buffer.from(READABLE).toString('base64');
  const run = (script: string) => obfuscatedScriptRule.run(page(`<script>${script}</script>`));

  it.each([
    ['a bundle that asks for the global object', `${READABLE};var g=Function("return this")();`],
    ['a loader with a constructor call', `${READABLE};var f=new Function("a","return a*2");`],
    ['an embedded image beside one', `${READABLE};var f=new Function("a","return a");var i="data:image/png;base64,${BASE64}";`],
    ['text in another script, escaped', `${READABLE};var f=new Function("a","return a");var t="${'\\u0627\\u0644\\u003c'.repeat(80)}";`],
  ])('passes %s', async (_, script) => {
    expect((await run(script)).status).toBe('pass');
  });

  it.each([
    ['eval of a base64 string', `eval(atob("${BASE64}"))`, 'base64'],
    ['a base64 string in pieces', `new Function(${BASE64.match(/.{1,60}/g)!.map((part) => `atob("${part}")`).join('+')})()`, 'base64'],
    ['a list of base64 strings', `var p=[${BASE64.match(/.{1,80}/g)!.map((part) => `"${part}"`).join(',')}];eval(atob(p.join("")));`, 'base64'],
    ['a packed eval', `eval(function(p,a,c,k,e,d){while(c--)p=p.replace(k[c],e(c));return p}('${READABLE.replace(/'/g, '')}',62,9,'a|b'.split('|'),0,{}))`, 'packed eval'],
    ['names from an obfuscator', `${READABLE};var _0x3f2a=['log'];(function(_0x1b){eval(_0x1b)})(_0x3f2a[0]);`, '_0x3f2a'],
    ['escaped letters', `${READABLE};window["${[...'evaluateThisHiddenProgramTextAtOnceNowPlease'].map((c) => `\\x${c.charCodeAt(0).toString(16)}`).join('')}"];eval(x);`, 'escapes'],
    ['character codes', `${READABLE};eval(String.fromCharCode(${[...READABLE.slice(0, 120)].map((c) => c.charCodeAt(0)).join(',')}));`, 'character codes'],
  ])('warns of %s', async (_, script, sign) => {
    const result = await run(script);
    expect(result.status).toBe('warn');
    expect(result.message).toContain(sign);
  });
});

describe('security-x-content-type-options', () => {
  const run = (value: string) => xContentTypeRule.run(page('', { headers: { 'x-content-type-options': value } }));

  it('reads the first value, as a browser does', async () => {
    expect(await run('nosniff, nosniff')).toMatchObject({ status: 'pass', details: { valuesSent: 2 } });
    expect((await run('NoSniff')).details).not.toHaveProperty('valuesSent');
    expect((await run('foo, nosniff')).status).toBe('fail');
  });
});

describe('security-csp-xss', () => {
  const run = (policy: string) => cspXssRule.run(page('', { headers: { 'content-security-policy': `${policy}; object-src 'none'; base-uri 'none'` } }));

  it('fails a policy that lets scripts come as data: URLs, and still names the hosts', async () => {
    const result = await run("script-src 'self' https://cdn.example.net data:");
    expect(result).toMatchObject({ status: 'fail', details: { critical: ['script-src allows data: URLs'], advisory: [expect.stringContaining('(https://cdn.example.net)')] } });
  });

  it.each([
    ["'strict-dynamic', which ignores it", "script-src 'nonce-a' 'strict-dynamic' data:", 'pass'],
    ['images and fonts', "script-src 'self'; img-src data:; font-src data:", 'pass'],
    ['blob:', "script-src 'self' blob:", 'warn'],
  ])('does not for %s', async (_, policy, status) => {
    expect((await run(policy)).status).toBe(status);
  });
});

describe('security-csp-xss and a report-only policy', () => {
  const run = (script: string, headers = {}) =>
    cspXssRule.run(page('', { headers: { 'content-security-policy-report-only': `script-src ${script}; object-src 'none'; base-uri 'none'`, ...headers } }));

  it.each([
    ["'self' 'unsafe-inline'", 'fail'],
    ["'self' https://cdn.example.net", 'warn'],
    ["'self'", 'pass'],
  ])('says it stops no script: %s', async (script, status) => {
    const result = await run(script);
    expect(result).toMatchObject({ status, details: { reportOnly: true } });
    expect(result.message).toContain('is report-only, so it stops no script');
  });

  it('grades the enforced one when both are sent', async () => {
    expect((await run("'unsafe-inline'", { 'content-security-policy': "script-src 'self'; object-src 'none'; base-uri 'none'" })).message).toBe('Content-Security-Policy meaningfully restricts script execution');
  });
});

describe('security-brand-impersonation', () => {
  const run = (body: string, url = 'https://www.example.com/') => brandImpersonationRule.run(page(body, { url }));

  it.each([
    ["the site's own sign-in host", '<a href="https://auth.example.com/google">Sign in with Google</a>'],
    ['a sign-in service', '<a href="https://example.eu.auth0.com/authorize">Continue with Microsoft</a>'],
    ['an article on the subject', '<a href="https://help.test/">How to sign in with Google: a guide</a>'],
  ])('passes %s', async (_, body) => {
    expect((await run(body)).status).toBe('pass');
  });

  it.each([
    ['another domain', '<a href="https://google-login.test/">Sign in with Google</a>'],
    ['one behind an arrow and an icon', '<a href="https://google-login.test/"><svg><title>Google logo</title></svg> Sign in with Google →</a>'],
    ['a form around the button', '<form action="https://google-login.test/"><label>Email</label><button>Continue with Google</button></form>'],
  ])('warns of %s', async (_, body) => {
    expect((await run(body)).status).toBe('warn');
  });

  it("does not take somebody else's site under a shared domain for this one", async () => {
    expect((await run('<a href="https://other.github.io/">Sign in with Apple</a>', 'https://me.github.io/')).status).toBe('warn');
  });
});

describe('security-form-https', () => {
  const run = (body: string, url?: string) => formHttpsRule.run(page(body, url ? { url } : {}));

  it('reads the address on a submit button, inside the form or tied to it', async () => {
    expect(await run('<form action="/a" method="post"><button formaction="HTTP://pay.test/x">Pay</button></form>')).toMatchObject({
      status: 'fail',
      message: '1 form submits to insecure HTTP URLs',
      details: { insecureForms: [{ action: 'HTTP://pay.test/x', method: 'post', button: 'Pay' }] },
    });
    expect((await run('<form id="f" action="/a"></form><input type="submit" form="f" formaction="http://pay.test/x" formmethod="post" value="Go">')).status).toBe('fail');
    expect((await run('<form action="/a" method="post"><button formmethod="get" formaction="http://pay.test/x">Look</button></form>')).status).toBe('warn');
  });

  it('counts a form once', async () => {
    const both = await run('<form action="http://a.test/"><button formaction="http://b.test/">B</button></form>');
    expect(both.message).toBe('1 form submits to insecure HTTP URLs');
  });

  it.each([
    ['a button that does not submit', '<form action="/a"><button type="button" formaction="http://pay.test/x">Pay</button></form>'],
    ['one that closes a dialog', '<form action="/a"><button formmethod="dialog" formaction="http://pay.test/x">Close</button></form>'],
    ['one of no form', '<form action="/a"></form><button formaction="http://pay.test/x">Pay</button>'],
    ['one to this site', '<form action="/a"><button formaction="/b">B</button></form>'],
  ])('passes %s', async (_, body) => {
    expect((await run(body)).status).toBe('pass');
  });

  it('leaves a development server alone here too', async () => {
    const local = 'http://localhost:3000/';
    expect((await run(`<form action="/a"><button formaction="${local}b">B</button></form>`, local)).status).toBe('not-measured');
  });
});

describe('security-mixed-content', () => {
  const run = (body: string, more?: Partial<AuditContext>) => mixedContentRule.run(page(body, more));
  const FONT = '<style>@font-face{font-family:a;src:url(http://cdn.test/a.woff2)}</style>';

  it.each([
    ['a srcset', '<img src="/a.jpg" srcset="/a.jpg 1x, http://cdn.test/b.jpg 2x">', 'fail'],
    ['a <picture>', '<picture><source srcset="http://cdn.test/a.webp"><img src="/a.jpg"></picture>', 'fail'],
    ['a scheme in capitals', '<script src="HTTP://cdn.test/a.js"></script>', 'fail'],
    ['an imported stylesheet', '<style>@import "http://cdn.test/a.css";</style>', 'fail'],
    ['a font', FONT, 'fail'],
    ['a background, which the browser upgrades', '<style>p{background:url("http://cdn.test/a.png")}</style>', 'warn'],
  ])('finds %s', async (_, body, status) => {
    expect(await run(body)).toMatchObject({ status, details: { totalMixed: 1 } });
  });

  it.each([
    ['a link', '<a href="http://other.test/">Other</a><link rel="profile" href="http://gmpg.org/xfn/11">'],
    ['an address in a CSS comment', '<style>/* url(http://cdn.test/a.png) */ p{color:red}</style>'],
    ['the name of a language', '<style>@namespace svg url(http://www.w3.org/2000/svg);</style>'],
  ])('is silent about %s', async (_, body) => {
    expect((await run(body)).status).toBe('pass');
  });

  it('passes what an enforced policy upgrades, and lists it', async () => {
    const upgraded = { status: 'pass', details: { upgradedByPolicy: true, totalMixed: 1 } };
    const policy = "default-src 'self'; upgrade-insecure-requests";
    expect(await run(FONT, { headers: { 'content-security-policy': policy } })).toMatchObject(upgraded);
    expect(await run(`<meta http-equiv="Content-Security-Policy" content="${policy}">${FONT}`)).toMatchObject(upgraded);
    expect((await run(FONT, { headers: { 'content-security-policy-report-only': policy } })).status).toBe('fail');
  });
});
