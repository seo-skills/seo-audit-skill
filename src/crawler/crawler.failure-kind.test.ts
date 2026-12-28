import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { Crawler } from './crawler.js';
import type { FetchResult } from './fetcher.js';
import { AuditError } from '../shared/errors.js';

describe('a linked page that gives no answer', () => {
  it('is recorded with the reason: a dead name is not a slow server', async () => {
    const html = '<a href="/dead">a</a> <a href="/shut">b</a> <a href="/slow">c</a>';
    const failed = (code: string) => new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) });
    const errors: Record<string, Error> = {
      '/dead': failed('ENOTFOUND'),
      '/shut': failed('ECONNREFUSED'),
      '/slow': new AuditError('timeout', 'did not respond', { cause: new Error('aborted') }),
    };
    const crawler = new Crawler({
      maxPages: 10,
      perHostDelayMs: 0,
      respectRobots: false,
      fetchPage: async (url: string) => {
        const error = errors[new URL(url).pathname];
        if (error) throw error;
        return { html, $: cheerio.load(html), headers: { 'content-type': 'text/html' }, statusCode: 200, responseTime: 1, finalUrl: url } as FetchResult;
      },
    });
    await crawler.crawl('https://shop.test/');
    const { formStatus } = crawler.buildSiteContext();
    expect(Object.keys(errors).map((path) => formStatus!.get(`https://shop.test${path}`)?.failure)).toEqual(['dns', 'refused', 'timeout']);
  });
});
