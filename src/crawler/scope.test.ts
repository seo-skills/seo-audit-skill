/** Which hosts a crawl covers, and the registrable domain that decides it */
import { describe, expect, it } from 'vitest';
import { CrawlScope, hostPatternProblem, registrableDomain } from './scope.js';

describe('registrableDomain', () => {
  it.each([
    ['www.example.com', 'example.com'],
    ['example.com', 'example.com'],
    ['a.b.example.co.uk', 'example.co.uk'],
    ['www.example.com.tr', 'example.com.tr'],
    ['shop.example.com.au', 'example.com.au'],
    ['magaza.myshopify.com', 'magaza.myshopify.com'],
    ['www.team.vercel.app', 'team.vercel.app'],
    ['Docs.Example.COM.', 'example.com'],
    ['co.uk', null],
    ['myshopify.com', null],
    ['localhost', null],
    ['127.0.0.1', null],
    ['[::1]', null],
  ])('%s is %s', (host, domain) => expect(registrableDomain(host)).toBe(domain));
});

describe('CrawlScope', () => {
  const scope = (options: ConstructorParameters<typeof CrawlScope>[0], start = 'www.example.com') => {
    const made = new CrawlScope(options);
    made.settle(start);
    return made;
  };

  it('covers the start host alone unless told otherwise', () => {
    const own = scope({ excludeHosts: ['www.example.com'] });
    expect(own.wide).toBe(false);
    expect(own.includes('www.example.com')).toBe(true);
    expect(own.includes('support.example.com')).toBe(false);
  });

  it('covers every host of the domain, and no lookalike', () => {
    const wide = scope({ includeSubdomains: true, excludeHosts: ['old.example.com', '*.dev.example.com'] });
    for (const host of ['example.com', 'support.example.com', 'a.b.example.com']) expect(wide.includes(host)).toBe(true);
    for (const host of ['notexample.com', 'example.com.evil.test', 'old.example.com', 'x.dev.example.com']) expect(wide.includes(host)).toBe(false);
    expect(wide.includes('dev.example.com')).toBe(true);
  });

  it('keeps to the start host on a shared domain, whose neighbours are other customers', () => {
    const shop = scope({ includeSubdomains: true }, 'shop.myshopify.com');
    expect(shop.includes('other.myshopify.com')).toBe(false);
    expect(scope({ includeSubdomains: true }, '127.0.0.1').includes('127.0.0.2')).toBe(false);
  });

  it('covers a listed host and nothing else of its domain', () => {
    const listed = scope({ hosts: ['help.partner.test', '*.cdn.test'] });
    expect(listed.includes('help.partner.test')).toBe(true);
    expect(listed.includes('a.cdn.test')).toBe(true);
    expect(listed.includes('cdn.test')).toBe(false);
    expect(listed.includes('support.example.com')).toBe(false);
  });

  it('says what is wrong with an entry that is not a host', () => {
    expect(hostPatternProblem('support.example.com')).toBeNull();
    expect(hostPatternProblem('*.example.com')).toBeNull();
    for (const entry of ['', 'https://example.com', 'example.com/path', 'example.com:80', 'a.*.com']) expect(hostPatternProblem(entry)).not.toBeNull();
  });
});
