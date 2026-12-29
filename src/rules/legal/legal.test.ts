import * as cheerio from 'cheerio';
import { describe, it, expect } from 'vitest';
import { jsUsage } from '../../render/coverage.js';
import { cookieConsentRule } from './cookie-consent.js';
import type { AuditContext } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';

// Helper to create AuditContext
function createContext(html: string, url = 'https://example.com/'): AuditContext {
  return createTestContext(html, { url });
}

describe('cookieConsentRule', () => {
  it('should pass when cookie consent banner is present', async () => {
    const html = `
      <html>
        <body>
          <div class="cookie-consent-banner">
            <p>We use cookies</p>
            <button>Accept</button>
          </div>
          <main>Content</main>
        </body>
      </html>
    `;
    const context = createContext(html);
    const result = await cookieConsentRule.run(context);
    expect(result.status).toBe('pass');
    expect(result.details?.hasConsent).toBe(true);
  });

  it('should detect OneTrust consent platform', async () => {
    const html = `
      <html>
        <head>
          <script src="https://cdn.onetrust.com/consent.js"></script>
        </head>
        <body><main>Content</main></body>
      </html>
    `;
    const context = createContext(html);
    const result = await cookieConsentRule.run(context);
    expect(result.status).toBe('pass');
    expect(result.details?.detected).toContain('Script: onetrust.com');
  });

  it('should detect CookieYes consent platform', async () => {
    const html = `
      <html>
        <head>
          <script src="https://cdn.cookieyes.com/client_data/abc123.js"></script>
        </head>
        <body><main>Content</main></body>
      </html>
    `;
    const context = createContext(html);
    const result = await cookieConsentRule.run(context);
    expect(result.status).toBe('pass');
    expect(result.details?.detected).toContain('Script: cookieyes.com');
  });

  it('should detect Cookiebot consent platform', async () => {
    const html = `
      <html>
        <body>
          <div id="cookiebot-banner">Accept cookies?</div>
          <main>Content</main>
        </body>
      </html>
    `;
    const context = createContext(html);
    const result = await cookieConsentRule.run(context);
    expect(result.status).toBe('pass');
    expect(result.details?.hasConsent).toBe(true);
  });

  it('should detect consent buttons', async () => {
    const html = `
      <html>
        <body>
          <div class="overlay">
            <button>Accept Cookies</button>
            <button>Manage Cookie Preferences</button>
          </div>
          <main>Content</main>
        </body>
      </html>
    `;
    const context = createContext(html);
    const result = await cookieConsentRule.run(context);
    expect(result.status).toBe('pass');
    expect(result.details?.hasConsent).toBe(true);
  });

  it('should warn when tracking present but no consent mechanism', async () => {
    const html = `
      <html>
        <head>
          <script src="https://www.googletagmanager.com/gtag/js"></script>
        </head>
        <body><main>Content</main></body>
      </html>
    `;
    const context = createContext(html);
    const result = await cookieConsentRule.run(context);
    expect(result.status).toBe('warn');
    expect(result.details?.hasTracking).toBe(true);
  });

  it('should pass when no tracking and no consent (not required)', async () => {
    const html = `
      <html>
        <body><main>Just content, no tracking</main></body>
      </html>
    `;
    const context = createContext(html);
    const result = await cookieConsentRule.run(context);
    expect(result.status).toBe('pass');
    expect(result.details?.hasConsent).toBe(false);
    expect(result.details?.hasTracking).toBe(false);
  });

  it('should detect GDPR consent elements', async () => {
    const html = `
      <html>
        <body>
          <div id="gdpr-consent-modal">
            <p>GDPR consent required</p>
            <button>Accept All</button>
          </div>
          <main>Content</main>
        </body>
      </html>
    `;
    const context = createContext(html);
    const result = await cookieConsentRule.run(context);
    expect(result.status).toBe('pass');
    expect(result.details?.hasConsent).toBe(true);
  });
});

describe('a banner the audit had no way to see', () => {
  const HTML = '<script async src="https://www.googletagmanager.com/gtag/js?id=G-X"></script><script src="/app.js"></script><main>Content</main>';
  const rendered = (source: string | null, dom = HTML) =>
    Object.assign(createContext(HTML), {
      renderedHtml: dom,
      rendered$: cheerio.load(dom),
      ...(source !== null && { coverage: { js: jsUsage('https://example.com/app.js', source, [], 'https://example.com/'), css: [] } }),
    });

  it('is not denied when a script of the page names one that comes later', async () => {
    const late = `setTimeout(()=>{show({panel:"cookie-consent-module__x1__panel"})},1e4)`;
    const result = await cookieConsentRule.run(rendered(late));
    expect(result).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', details: { hasTracking: true, script: 'https://example.com/app.js' } });
    expect(result.message).toContain('cookie-consent-module__x1__panel');
    const container = await cookieConsentRule.run(rendered(`load("https://consent.cookiebot.com/uc.js")`));
    expect(container.details).toMatchObject({ names: 'cookiebot.com' });
  });

  it('is reported missing when the scripts were read and none names one', async () => {
    const plain = `track("page");menu("open");note("We write about cookie consent here", "/blog/cookie-consent-guide");params.x="gdpr_consent";tcf.gdprConsent=1;link("https:\\/\\/cookieconsent.example.com\\/")`;
    expect((await cookieConsentRule.run(rendered(plain))).status).toBe('warn');
  });

  it('passes once the render has it', async () => {
    const dom = `${HTML}<div role="dialog" class="cookie-consent-module__x1__panel"><button>Accept</button></div>`;
    expect((await cookieConsentRule.run(rendered('', dom))).status).toBe('pass');
  });

  it('is left open when the scripts of the render were not read', async () => {
    expect(await cookieConsentRule.run(rendered(null))).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  });

  it('is left open without a render, with trackers in the HTML or not', async () => {
    expect(await cookieConsentRule.run(createContext(HTML))).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
    expect(await cookieConsentRule.run(createContext('<script src="/app.js"></script>'))).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
    const stopped = Object.assign(createContext(HTML), { renderProblem: { kind: 'load-timeout' as const, message: 'The page never finished loading' } });
    expect(await cookieConsentRule.run(stopped)).toMatchObject({
      status: 'not-measured',
      reason: 'could-not-verify',
      message: expect.stringContaining('The page never finished loading'),
    });
  });
});
