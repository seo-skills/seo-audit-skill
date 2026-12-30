/**
 * Links that work, and were reported as broken, empty or badly written; and
 * the words said about those that do not.
 */
import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { createAuditContext, type FetchResult } from '../../crawler/fetcher.js';
import type { AuditContext, AuditRule, RuleResult, SiteContext, UrlInfo } from '../../types.js';
import { brokenInternalRule } from './broken-internal.js';
import { invalidLinksRule } from './invalid-links.js';

const PAGE = 'https://shop.test/list';

/** A page as the crawler reads it */
function page(html: string, extra: Partial<AuditContext> = {}): AuditContext {
  const fetched = { html, $: cheerio.load(html), headers: {}, statusCode: 200, responseTime: 1 } as FetchResult;
  return { ...createAuditContext(PAGE, fetched), ...extra };
}
const run = async (rule: AuditRule, context: AuditContext): Promise<RuleResult> => rule.run(context);

/** A service that knows these answers */
function answering(answers: Record<string, Partial<UrlInfo>>): NonNullable<AuditContext['urls']> {
  const ask = async (url: string) => ({ url, finalUrl: url, status: 200, headers: {}, ...answers[url] }) as UrlInfo;
  return { status: ask, get: ask, firstHop: ask } as unknown as NonNullable<AuditContext['urls']>;
}
const seen = (answers: Record<string, number>): SiteContext =>
  ({ formStatus: new Map(Object.entries(answers).map(([url, status]) => [url, { status }])), normalize: (url: string) => url }) as unknown as SiteContext;

describe('links-invalid: the first line of a table of contents', () => {
  it('leaves out the one "#" among links to sections', async () => {
    const contents = '<ul><li><a href="#">Overview</a></li><li><a href="#a">A</a></li><li><a href="#b">B</a></li></ul>';
    expect(await run(invalidLinksRule, page(contents))).toMatchObject({ status: 'pass', details: { linksToThisPage: 1 } });
  });

  it.each([
    ['a menu that a script opens', '<ul><li><a href="#">Shop</a></li><li><a href="/a">A</a></li><li><a href="/b">B</a></li></ul>'],
    ['more than one', '<ul><li><a href="#">A</a></li><li><a href="#">B</a></li><li><a href="#b">C</a></li></ul>'],
  ])('still names %s', async (_, html) => {
    expect((await run(invalidLinksRule, page(html))).status).toBe('warn');
  });
});

describe('links-broken-internal: a server error', () => {
  const HTML = '<a href="/a">A</a><a href="/b">B</a>';
  const A = 'https://shop.test/a';
  const B = 'https://shop.test/b';

  it('is asked once more, and forgotten when it has passed', async () => {
    const context = page(HTML, { site: seen({ [A]: 500, [B]: 200 }), urls: answering({}) });
    expect(await run(brokenInternalRule, context)).toMatchObject({ status: 'pass', details: { answeredOnSecondTry: 1 } });
  });

  it('that stays is the fault of the page', async () => {
    const context = page(HTML, { site: seen({ [A]: 500, [B]: 200 }), urls: answering({ [A]: { status: 502 } }) });
    expect(await run(brokenInternalRule, context)).toMatchObject({
      status: 'fail',
      message: '1 internal link leads to a server error (HTTP 502) out of 2',
      details: { serverErrorCount: 1, brokenLinks: [{ href: A, statusCode: 502 }] },
    });
  });

  it('stands when the second try gets no answer', async () => {
    const context = page(HTML, { site: seen({ [A]: 504, [B]: 200 }), urls: answering({ [A]: { status: 0, failure: 'timeout' } }) });
    expect(await run(brokenInternalRule, context)).toMatchObject({ status: 'fail', details: { brokenLinks: [{ statusCode: 504 }] } });
  });

  it('is not asked for when the page is gone, and names where a redirect ended', async () => {
    const context = page(HTML, { site: seen({ [A]: 404 }), urls: answering({ [B]: { status: 404, finalUrl: 'https://old.test/x' } }) });
    expect(await run(brokenInternalRule, context)).toMatchObject({
      status: 'fail',
      message: 'Found 2 broken internal links out of 2',
      details: { brokenLinks: [{ href: A, statusCode: 404 }, { href: B, statusCode: 404, finalUrl: 'https://old.test/x' }] },
    });
  });
});
