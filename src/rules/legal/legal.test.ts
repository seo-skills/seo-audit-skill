import { describe, it, expect } from 'vitest';
import { cookieConsentRule } from './cookie-consent.js';
import type { AuditContext } from '../../types.js';
import * as cheerio from 'cheerio';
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
