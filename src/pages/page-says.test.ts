import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import type { CrawledPage } from '../crawler/crawler.js';
import { createAuditContext } from '../crawler/fetcher.js';
import { pageRecord } from '../site/page-record.js';
import { compressionOf, hreflangCodesOf, modifiedDayOf } from './page-says.js';

const jsonLd = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
const day = (html: string) => modifiedDayOf(load(html));

describe('the hreflang codes of a page', () => {
  it('are those of its HTML and its header, each once and in one case', () => {
    const $ = load('<link rel="alternate" hreflang="en-GB" href="/gb"><link rel="alternate" hreflang="de" href="/de"><link rel="alternate" hreflang="fr"><link rel="alternate" type="application/rss+xml" href="/feed">');
    const link = '<https://example.com/de>; rel="alternate"; hreflang="DE", <https://example.com/es>; rel="alternate"; hreflang="es", <https://example.com/a>; rel="canonical"';
    expect(hreflangCodesOf($, { link })).toBe('de, en-gb, es');
  });

  it('are none, and one that is written wrong stays one', () => {
    expect(hreflangCodesOf(load('<p>Text</p>'), {})).toBe('');
    expect(hreflangCodesOf(load('<link rel="alternate" hreflang="en, de" href="/">'), {})).toBe('en de');
  });
});

describe('the day a page says it was last changed', () => {
  it('is in its JSON-LD first, then its meta tags, then its microdata', () => {
    const meta = '<meta property="article:modified_time" content="2025-02-02T10:00:00+03:00">';
    const micro = '<time itemprop="dateModified" datetime="2025-03-03">March</time>';
    expect(day(jsonLd({ '@graph': [{ '@type': 'WebPage', dateModified: '2025-01-01T23:30:00-05:00' }] }) + meta + micro)).toBe('2025-01-01');
    expect(day(meta + micro)).toBe('2025-02-02');
    expect(day('<meta property="og:updated_time" content="2025-02-03">')).toBe('2025-02-03');
    expect(day(micro)).toBe('2025-03-03');
  });

  it('is not that of a comment, a review or an entry of a list', () => {
    const dated = { '@type': 'Comment', dateModified: '2025-01-01' };
    expect(day(jsonLd({ '@type': 'Article', comment: [dated], review: dated }))).toBe('');
    expect(day(jsonLd({ '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', item: dated }] }))).toBe('');
    expect(day(jsonLd({ '@type': 'WebPage', mainEntity: { '@type': 'Article', dateModified: '2025-01-02' } }))).toBe('2025-01-02');
    expect(day('<div itemprop="comment"><time itemprop="dateModified" datetime="2025-01-01"></time></div>')).toBe('');
  });

  it('is none for a date that is no day, or that can be read two ways', () => {
    for (const written of ['2025-02-31', '01/02/2025', 'yesterday', '', '2025-01-011']) expect(day(jsonLd({ '@type': 'Article', dateModified: written })), written).toBe('');
    expect(day('<p>Text</p>')).toBe('');
  });
});

it('names how a response was compressed', () => {
  const how = (value?: string) => compressionOf(value === undefined ? {} : { 'content-encoding': value });
  expect([how(), how(''), how('identity'), how('br'), how(' GZIP '), how('x-gzip'), how('zstd'), how('deflate'), how('compress'), how('aws-chunked, br')]).toEqual(['none', 'none', 'none', 'br', 'gzip', 'gzip', 'zstd', 'deflate', 'other', 'br']);
});

describe('the record of a page', () => {
  const crawled = (html: string, headers: Record<string, string>, more: Partial<CrawledPage> = {}): CrawledPage => ({
    url: 'https://example.com/',
    context: createAuditContext('https://example.com/', { $: load(html), html, headers, statusCode: 200, responseTime: 5 } as never, {}),
    ...more,
  });

  it('has them, noindex also where a canonical names another page', () => {
    const html = '<html><head><link rel="canonical" href="/other"><link rel="alternate" hreflang="de" href="/de"><meta property="article:modified_time" content="2025-02-02"></head><body></body></html>';
    expect(pageRecord(crawled(html, { 'x-robots-tag': 'noindex', 'content-encoding': 'br' }), 0)).toMatchObject({ noindex: true, nofollow: false, hreflangCodes: 'de', modifiedOn: '2025-02-02', compression: 'br' });
    expect(pageRecord(crawled('<p>Text</p>', { 'content-type': 'text/html' }), 0)).toMatchObject({ noindex: false, hreflangCodes: '', modifiedOn: '', compression: 'none' });
    // A crawl stored without headers does not say
    expect(pageRecord(crawled('<p>Text</p>', {}), 0).compression).toBeNull();
  });

  it('does not know them of what is no page', () => {
    const unknown = { noindex: null, hreflangCodes: null, modifiedOn: null, compression: null };
    expect(pageRecord(crawled('', {}, { notHtml: true }), 0)).toMatchObject(unknown);
    expect(pageRecord(crawled('<p>Text</p>', { 'content-encoding': 'br' }), 0, { redirect: true })).toMatchObject(unknown);
  });
});
