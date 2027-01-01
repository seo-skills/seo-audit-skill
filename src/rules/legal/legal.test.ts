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
  it('knows the window of a consent service by the name the service gives it', async () => {
    const run = (name: string) => cookieConsentRule.run(createContext(`<html><body><div ${name}><p>Choose</p></div><main>Content</main></body></html>`));
    for (const name of ['id="didomi-host"', 'class="efilli-layout-default"', 'id="usercentrics-root"', 'class="cerez-uyarisi"']) {
      expect((await run(name)).details, name).toMatchObject({ hasConsent: true });
    }
    expect((await run('class="choices"')).details).toMatchObject({ hasConsent: false });
  });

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

describe('the trackers a page without a banner loads', () => {
  const judge = (html: string) => cookieConsentRule.run(createContext(html));

  it('are named by address, without the query string', async () => {
    const result = await judge('<script async src="https://www.googletagmanager.com/gtag/js?id=G-SECRET1"></script><script>gtag("config", "G-SECRET1")</script>');
    expect(result).toMatchObject({ status: 'warn', details: { hasTracking: true, trackers: ["an inline gtag('config') call", 'www.googletagmanager.com/gtag/js'] } });
    expect(result.message).toContain("(tracking scripts: an inline gtag('config') call, www.googletagmanager.com/gtag/js)");
    expect(JSON.stringify(result)).not.toContain('G-SECRET1');
  });

  it("are named from an inline loader and from the site's own script", async () => {
    const result = await judge(`<script>(function(){ load("https://static.hotjar.com/c/hotjar-1.js?sv=6"); load("https://bat.bing.com/bat.js") })()</script><script src="/js/analytics.js?v=2"></script>`);
    expect(result.details?.trackers).toEqual(['bat.bing.com', 'example.com/js/analytics.js', 'static.hotjar.com']);
  });

  it('are each named once, three in the message and all in the details', async () => {
    const result = await judge(
      ['www.google-analytics.com/analytics.js', 'connect.facebook.net/en_US/fbevents.js', 'static.hotjar.com/c/h.js', 'www.google-analytics.com/ga.js']
        .map((src) => `<script src="https://${src}"></script>`)
        .join('') + '<script>x("https://www.google-analytics.com/collect")</script>'
    );
    expect(result.details?.trackers).toHaveLength(4);
    expect(result.message).toContain('(tracking scripts: connect.facebook.net/en_US/fbevents.js, static.hotjar.com/c/h.js, www.google-analytics.com/analytics.js and 1 more)');
  });

  it('are not said to have set cookies', async () => {
    const result = await judge('<script src="https://www.google-analytics.com/analytics.js"></script>');
    expect(result.message).toContain('Whether they set cookies was not checked');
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
