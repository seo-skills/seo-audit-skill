import { describe, it, expect } from 'vitest';
import { isNonHtmlResource } from './link-discovery.js';

describe('isNonHtmlResource', () => {
  it('knows Cloudflare’s own endpoints, which are no page of the site', () => {
    expect(isNonHtmlResource('https://example.com/cdn-cgi/l/email-protection')).toBe(true);
    expect(isNonHtmlResource('https://example.com/docs/cdn-cgi/')).toBe(false);
    expect(isNonHtmlResource('https://example.com/about')).toBe(false);
  });
});
