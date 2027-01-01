/** Advice of a check that says what the general text of the check says as well, and what can go wrong first */
import { describe, expect, it } from 'vitest';
import type { AuditContext, AuditRule } from '../types.js';
import { FIX_SUGGESTIONS } from '../reporters/fix-suggestions.js';
import { adviceText } from '../reporters/own-advice.js';
import { createTestContext, createTestSite } from '../testing/test-context.js';
import { landmarkRegionsRule } from './a11y/landmark-regions.js';
import { zoomDisabledRule } from './a11y/zoom-disabled.js';
import { wordCountRule } from './content/word-count.js';
import { invalidHeadRule } from './htmlval/invalid-head.js';
import { caseNormalizationRule } from './redirect/case-normalization.js';
import { cspRule } from './security/csp.js';
import { hstsDirectivesRule } from './security/hsts-directives.js';
import { sslExpiryRule } from './security/ssl-expiry.js';
import { duplicateOgRule } from './social/duplicate-og.js';

const advice = async (rule: AuditRule, html = '', overrides: Partial<AuditContext> = {}) => adviceText((await rule.run(createTestContext(html, overrides))).details);

describe('advice that can break a site says so first', () => {
  const csp = (value: string) => advice(cspRule, '', { headers: { 'content-security-policy': value } });
  const hsts = (value: string) => advice(hstsDirectivesRule, '<p>x</p>', { url: 'https://example.com/', headers: { 'strict-transport-security': value } });

  it('a new directive of a policy is tried in Report-Only, whichever it is', async () => {
    for (const value of ["frame-ancestors 'self'", "script-src 'self'; style-src 'self'; img-src 'self'; frame-ancestors 'self'"]) expect(await csp(value), value).toMatch(/Content-Security-Policy-Report-Only first/);
  });

  it('includeSubDomains waits for the subdomains, and preload goes in last', async () => {
    const both = await hsts('max-age=31536000');
    expect(both).toMatch(/^Add includeSubDomains and preload to the Strict-Transport-Security header once every subdomain works over HTTPS; put preload in last/);
    expect(both).toContain('only on the registered domain (example.com, not www.example.com)');
    expect(await hsts('max-age=31536000; preload')).not.toContain('preload in last');
  });

  it('so do the general texts', () => {
    expect(FIX_SUGGESTIONS['security-hsts']).toContain('try a short one first');
    expect(FIX_SUGGESTIONS['security-hsts-directives']).toContain('preload last');
    expect(FIX_SUGGESTIONS['security-trusted-types']).toContain('Report-Only first');
    expect(FIX_SUGGESTIONS['security-coop']).toContain('same-origin-allow-popups where a sign-in or payment');
    expect(FIX_SUGGESTIONS['crawl-noindex-in-sitemap']).toMatch(/^Take noindexed pages out of the sitemap; remove the noindex only/);
  });
});

describe('advice that says as much as the general text', () => {
  it('names the other landmarks a page without <main> lacks', async () => {
    expect(await advice(landmarkRegionsRule, '<div>Text</div>')).toMatch(/^Add <main> landmark to wrap primary content; the page also lacks .*nav/);
  });

  it('asks a short page for what is missing and not for a length', async () => {
    const text = await advice(wordCountRule, `<body><main><p>${'word '.repeat(150)}</p></main></body>`);
    expect(text).toContain('add what is missing');
    expect(text).not.toMatch(/500|1000/);
  });

  it('takes both limits off the zoom', async () => {
    const text = await advice(zoomDisabledRule, '<head><meta name="viewport" content="width=device-width, user-scalable=no"></head>');
    expect(text).toMatch(/user-scalable=no and maximum-scale out/);
  });

  it('keeps the canonical and hreflang above what closes <head>', async () => {
    const html = '<!doctype html><html><head><title>a</title><div>x</div></head><body><p>a</p></body></html>';
    expect(await advice(invalidHeadRule, html)).toMatch(/into <body>.*Keep the canonical and hreflang tags above anything else/);
  });

  it('puts a renewed certificate on every server and lets it renew itself', async () => {
    const day = 86_400_000;
    const tls = (left: number) => ({ host: 'example.com', checkedAt: 100 * day, validFrom: 0, validTo: (100 + left) * day, altNames: ['example.com'], untrusted: null, issuer: {}, subject: 'example.com' }) as unknown as NonNullable<AuditContext['tls']>;
    for (const left of [-1, 1]) expect(await advice(sslExpiryRule, '', { tls: tls(left) }), String(left)).toMatch(/every server or CDN that answers for this host, and turn on automatic renewal/);
  });

  it('gives the second way out of two letter cases', async () => {
    const text = await advice(caseNormalizationRule, '<link rel="canonical" href="https://example.com/about">', { url: 'https://example.com/About' });
    expect(text).toMatch(/^Redirect this address to the canonical one.*write the canonical in it instead$/);
  });

  it('names the share tags to write', async () => {
    const page = (path: string) => ({ url: `https://example.com/${path}`, html: `<head><title>${path}</title><meta property="og:title" content="Same"><meta property="og:description" content="Same text"></head><body>${path}</body>` });
    const { contexts } = await createTestSite([page('a'), page('b'), page('c')]);
    const text = adviceText((await duplicateOgRule.run(contexts.get('https://example.com/a')!)).details);
    expect(text).toMatch(/og:title and og:description.*twitter:title and twitter:description/);
  });
});
