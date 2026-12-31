/** The site's own link checks: all of them asked, in order, and few held at a time. */
import { describe, expect, it } from 'vitest';
import type { AuditContext, UrlInfo } from '../types.js';
import type { UrlService } from '../net/url-service.js';
import { loadAllRules } from '../rules/loader.js';
import { askForCrawl } from './request-checks.js';

describe('the link checks of a crawl', () => {
  it('ask every uncrawled link once, in page order, with a bounded number started', async () => {
    await loadAllRules();
    const url = 'https://site.test/';
    const hrefs = Array.from({ length: 1_000 }, (_, i) => `${url}p/${i}`);
    const asked: string[] = [];
    let started = 0;
    let most = 0;
    const urls = {
      status: async (href: string) => {
        asked.push(href);
        most = Math.max(most, ++started);
        await new Promise((resolve) => setImmediate(resolve));
        started--;
        // An answer that never came is not the end of the others
        if (href.endsWith('/7')) throw new Error('no answer');
        return {} as UrlInfo;
      },
    } as unknown as UrlService;
    const context = { url, links: hrefs.map((href) => ({ href, isInternal: true })), images: [], externalLinks: {}, imageCheck: {}, fileCheck: {} } as unknown as AuditContext;
    const run = { urls, phases: { time: (_: string, fn: () => Promise<void>) => fn() } } as never;
    await askForCrawl(run, [context, context], { willRun: () => true } as never, { externalLinks: {} } as never);
    expect(asked).toEqual(hrefs);
    expect(most).toBeLessThanOrEqual(200);
  });
});
