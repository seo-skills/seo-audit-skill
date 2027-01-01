import { describe, it, expect } from 'vitest';
import { isNonHtmlResource } from './link-discovery.js';

describe('isNonHtmlResource', () => {
  it('knows Cloudflare’s own endpoints, which are no page of the site', () => {
    expect(isNonHtmlResource('https://example.com/cdn-cgi/l/email-protection')).toBe(true);
    expect(isNonHtmlResource('https://example.com/docs/cdn-cgi/')).toBe(false);
    expect(isNonHtmlResource('https://example.com/about')).toBe(false);
  });

  it('knows installers and archives, which are too large to be pages', () => {
    for (const file of ['app-1.2.darwin-amd64.pkg', 'app.msi', 'Setup.EXE', 'app.dmg', 'app.tgz', 'app.tar.xz']) {
      expect(isNonHtmlResource(`https://example.com/dl/${file}`)).toBe(true);
    }
    expect(isNonHtmlResource('https://example.com/dl/pkg')).toBe(false);
  });
});
