import { afterEach, describe, expect, it, vi } from 'vitest';

const resolve4 = vi.hoisted(() => vi.fn());
vi.mock('node:dns/promises', async (original) => ({
  ...(await original<typeof import('node:dns/promises')>()),
  Resolver: class {
    resolve4 = resolve4;
  },
}));

import { UrlService } from './url-service.js';

const failWith = (code: string) => resolve4.mockRejectedValue(Object.assign(new Error(code), { code }));

function systemDoesNotFind(hostname: string): void {
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('fetch failed', {
      cause: Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND', syscall: 'getaddrinfo', hostname }),
    });
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  resolve4.mockReset();
});

describe('a host name the system did not find', () => {
  it.each(['ENOTFOUND', 'ENODATA'])('is missing when a DNS server says so (%s)', async (code) => {
    systemDoesNotFind('gone.example.org');
    failWith(code);
    const info = await new UrlService().status('https://gone.example.org/page');
    expect(info).toMatchObject({ verdict: 'broken', failure: 'dns' });
    expect(resolve4).toHaveBeenCalledWith('gone.example.org');
  });

  it.each(['ESERVFAIL', 'ETIMEOUT', 'EREFUSED', 'ECONNREFUSED'])('is not called missing when the DNS server fails (%s)', async (code) => {
    systemDoesNotFind('docs.example.org');
    failWith(code);
    const info = await new UrlService().status('https://docs.example.org/page');
    expect(info).toMatchObject({ verdict: 'unknown', failure: 'network' });
  });

  it('is not called missing when a DNS server knows its address', async () => {
    systemDoesNotFind('docs.example.org');
    resolve4.mockResolvedValue(['192.0.2.1']);
    expect((await new UrlService().status('https://docs.example.org/page')).verdict).toBe('unknown');
  });

  it('is asked about once, however many pages of the host are linked', async () => {
    systemDoesNotFind('gone.example.org');
    failWith('ENOTFOUND');
    const urls = new UrlService();
    await Promise.all(['a', 'b', 'c'].map((page) => urls.status(`https://gone.example.org/${page}`)));
    expect(resolve4).toHaveBeenCalledTimes(1);
  });
});
