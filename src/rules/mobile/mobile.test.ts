import { describe, it, expect } from 'vitest';
import { fontSizeRule } from './font-size.js';
import { horizontalScrollRule } from './horizontal-scroll.js';
import { interstitialsRule } from './interstitials.js';
import { imageMapsRule } from './image-maps.js';
import { viewportContentRule } from './viewport-content.js';
import type { AuditContext } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';

// Helper to create AuditContext
function createContext(html: string, url = 'https://example.com/'): AuditContext {
  return createTestContext(html, { url });
}

describe('fontSizeRule', () => {
  const run = (html: string) => fontSizeRule.run(createContext(html));

  it('is not measured without a render: a stylesheet or script decides the size', async () => {
    const result = await run('<html><head><style>.badge{font-size:8px}</style></head><body><p>Body text</p></body></html>');
    expect(result.status).toBe('not-measured');
    expect(result.reason).toBe('needs-render');
  });

  it('warns when a small part of the text is small', async () => {
    const result = await run(`<html><body><p>${'Readable body text. '.repeat(20)}</p><small style="font-size: 10px">Terms</small></body></html>`);
    expect(result.status).toBe('warn');
  });

  it('fails when inline styles write most of the text under 12px', async () => {
    const result = await run('<html><body><p style="font-size: 10px">Every word on this page is small</p></body></html>');
    expect(result.status).toBe('fail');
    expect(result.message).toContain('100%');
  });

  it('fails a base font size under 12px and reads rem', async () => {
    const result = await run('<html><body style="font-size: 0.5rem"><p>Text</p></body></html>');
    expect(result.status).toBe('fail');
    expect(result.details?.baseFontPx).toBe(8);
  });
});

describe('horizontalScrollRule', () => {
  it('does not call a page fine that it only read: the layout decides', async () => {
    const html = `
      <html>
        <head><meta name="viewport" content="width=device-width, initial-scale=1"></head>
        <body>
          <img src="test.jpg" style="max-width: 100%">
          <div style="width: 100%">Content</div>
        </body>
      </html>
    `;
    const context = createContext(html);
    const result = await horizontalScrollRule.run(context);
    expect(result.status).toBe('not-measured');
  });

  it('should warn for fixed width elements exceeding mobile viewport', async () => {
    const html = `
      <html>
        <head><meta name="viewport" content="width=device-width, initial-scale=1"></head>
        <body>
          <div style="width: 800px">Too wide</div>
        </body>
      </html>
    `;
    const context = createContext(html);
    const result = await horizontalScrollRule.run(context);
    expect(result.status).toBe('warn');
  });

  it('does not read image, video or iframe sizes, or 100vw, as overflow when a stylesheet may hold them in', async () => {
    const context = createContext(`<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/a.css"></head><body>
      <img src="a.jpg" width="1200"><img src="b.jpg" width="900" style="width: 1024px"><img src="c.jpg" width="1000">
      <picture><source srcset="d.webp" width="1536"><img src="d.jpg" width="1536"></picture>
      <svg width="930"></svg><video width="1280"></video>
      <iframe src="https://video.example/x" width="800"></iframe>
      <div style="width: 100vw">Full width</div>
      <pre>${'x'.repeat(200)}</pre>
    </body></html>`);
    expect((await horizontalScrollRule.run(context)).status).toBe('not-measured');
  });

  it('leaves out a fixed width that something holds in', async () => {
    const context = createContext(`<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>
      <div style="width: 1200px; max-width: 100%">held by max-width</div>
      <div style="overflow-x: auto"><table style="width: 900px"><tr><td>scrolls in its box</td></tr></table></div>
    </body></html>`);
    expect((await horizontalScrollRule.run(context)).status).toBe('not-measured');
  });

  it('counts a wide table once and warns at most', async () => {
    const context = createContext(`<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>
      <table style="width: 900px"><tr><td>a</td></tr></table>
      ${'<div style="width: 800px">wide</div>'.repeat(6)}
    </body></html>`);
    const result = await horizontalScrollRule.run(context);
    expect(result.status).toBe('warn');
    expect(result.details?.totalIssues).toBe(7);
  });
});

describe('interstitialsRule', () => {
  it('should pass for pages without popups', async () => {
    const html = `
      <html>
        <body>
          <header>Header</header>
          <main>Content</main>
          <footer>Footer</footer>
        </body>
      </html>
    `;
    const context = createContext(html);
    const result = await interstitialsRule.run(context);
    expect(result.status).toBe('pass');
  });

  it('should detect modal overlays', async () => {
    const html = `
      <html>
        <body>
          <div class="modal-overlay" style="position: fixed; z-index: 9999">
            <div class="modal-content">Subscribe!</div>
          </div>
          <main>Content</main>
        </body>
      </html>
    `;
    const context = createContext(html);
    const result = await interstitialsRule.run(context);
    expect(result.status).toBe('warn');
    expect((result.details?.issues as { type: string }[])[0].type).toContain('Popup');
  });

  it('leaves out a popup that its markup keeps closed', async () => {
    const context = createContext(`<html><body>
      <div class="popup" style="display: none; position: fixed; inset: 0"><form><input type="email"></form></div>
      <div hidden><div class="modal" style="position: fixed; height: 100vh">Closed</div></div>
      <div class="popup"><form action="/subscribe"><input type="email"><button>Subscribe</button></form></div>
      <div class="card-overlay" style="z-index: 2">A card</div>
      <main>Content</main>
    </body></html>`);
    expect((await interstitialsRule.run(context)).status).toBe('pass');
  });

  it('should not flag cookie consent banners', async () => {
    const html = `
      <html>
        <body>
          <div class="cookie-consent" style="position: fixed; bottom: 0">
            Accept cookies?
          </div>
          <main>Content</main>
        </body>
      </html>
    `;
    const context = createContext(html);
    const result = await interstitialsRule.run(context);
    expect(result.status).toBe('pass');
  });

  it('should not flag GDPR consent', async () => {
    const html = `
      <html>
        <body>
          <div id="gdpr-modal" class="overlay" style="position: fixed">
            Privacy settings
          </div>
          <main>Content</main>
        </body>
      </html>
    `;
    const context = createContext(html);
    const result = await interstitialsRule.run(context);
    expect(result.status).toBe('pass');
  });

  it('warns about an inline script that opens a popup on load', async () => {
    const context = createContext('<html><head><script>window.onload = () => widget.showPopup();</script></head><body><main>Content</main></body></html>');
    expect((await interstitialsRule.run(context)).status).toBe('warn');
  });

  it('does not take a script that mentions exit intent for a popup', async () => {
    const context = createContext(`<html><head><script>
      document.addEventListener('mouseout', track); const triggers = ['exit-intent', 'scroll'];
      function later() { widget.showPopup(); }
    </script></head><body><main>Content</main></body></html>`);
    expect((await interstitialsRule.run(context)).status).toBe('pass');
  });

  it('should detect splash screens', async () => {
    const html = `
      <html>
        <body>
          <div id="splash-screen" style="position: fixed; z-index: 9999">
            Loading...
          </div>
          <main>Content</main>
        </body>
      </html>
    `;
    const context = createContext(html);
    const result = await interstitialsRule.run(context);
    expect(result.status).toBe('warn');
  });

  it('should detect full-screen fixed elements', async () => {
    const html = `
      <html>
        <body>
          <div style="position: fixed; top: 0; height: 100vh">
            Welcome!
          </div>
          <main>Content</main>
        </body>
      </html>
    `;
    const context = createContext(html);
    const result = await interstitialsRule.run(context);
    expect(result.status).toBe('fail');
  });
});

describe('imageMapsRule', () => {
  it('should pass when no image map tags are present', async () => {
    const html = `
      <html>
        <body>
          <img src="photo.jpg" alt="Photo">
        </body>
      </html>
    `;
    const context = createContext(html);
    const result = await imageMapsRule.run(context);
    expect(result.status).toBe('pass');
  });

  it('should warn when the page uses a <map> with <area> tags', async () => {
    const html = `
      <html>
        <body>
          <img src="menu.jpg" usemap="#menu">
          <map name="menu">
            <area shape="rect" coords="0,0,100,100" href="/a">
            <area shape="rect" coords="100,0,200,100" href="/b">
          </map>
        </body>
      </html>
    `;
    const context = createContext(html);
    const result = await imageMapsRule.run(context);
    expect(result.status).toBe('warn');
    expect(result.details?.mapCount).toBe(1);
    expect(result.details?.areaCount).toBe(2);
  });
});

describe('viewportContentRule', () => {
  it('should pass for width=device-width with initial-scale=1', async () => {
    const html = `
      <html>
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1">
        </head>
        <body>Content</body>
      </html>
    `;
    const context = createContext(html);
    const result = await viewportContentRule.run(context);
    expect(result.status).toBe('pass');
  });

  it('should not be measured when no viewport meta tag exists', async () => {
    const html = `
      <html>
        <body>Content</body>
      </html>
    `;
    const context = createContext(html);
    const result = await viewportContentRule.run(context);
    expect(result.status).toBe('not-measured');
    expect(result.weight).toBe(0);
  });

  it('should warn when the width directive is missing', async () => {
    const html = `
      <html>
        <head>
          <meta name="viewport" content="initial-scale=1">
        </head>
        <body>Content</body>
      </html>
    `;
    const context = createContext(html);
    const result = await viewportContentRule.run(context);
    expect(result.status).toBe('warn');
    expect(result.message).toContain('width directive is missing');
  });

  it('passes width=device-width alone: browsers take initial-scale=1 from it', async () => {
    const html = `
      <html>
        <head>
          <meta name="viewport" content="width=device-width">
        </head>
        <body>Content</body>
      </html>
    `;
    const context = createContext(html);
    const result = await viewportContentRule.run(context);
    expect(result.status).toBe('pass');
  });

  it('should warn when initial-scale is not 1', async () => {
    const html = `
      <html>
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=0.5">
        </head>
        <body>Content</body>
      </html>
    `;
    const context = createContext(html);
    const result = await viewportContentRule.run(context);
    expect(result.status).toBe('warn');
    expect(result.message).toContain('initial-scale is set to "0.5" instead of 1');
  });

  it('should warn when minimum-scale is set', async () => {
    const html = `
      <html>
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1, minimum-scale=1">
        </head>
        <body>Content</body>
      </html>
    `;
    const context = createContext(html);
    const result = await viewportContentRule.run(context);
    expect(result.status).toBe('warn');
    expect(result.message).toContain('minimum-scale is set');
  });

  it('should report multiple content issues together', async () => {
    const html = `
      <html>
        <head>
          <meta name="viewport" content="initial-scale=2, minimum-scale=1">
        </head>
        <body>Content</body>
      </html>
    `;
    const context = createContext(html);
    const result = await viewportContentRule.run(context);
    expect(result.status).toBe('warn');
    expect((result.details?.issues as string[]).length).toBe(3);
  });
});
