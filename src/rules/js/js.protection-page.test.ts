/**
 * A bot protection service may answer the browser with its check in place of
 * the page. What the browser then held says nothing of the page's JavaScript.
 */
import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditContext } from '../../types.js';
import { canonicalMismatchRule } from './canonical-mismatch.js';
import { consoleErrorsRule } from './console-errors.js';
import { failedRequestsRule } from './failed-requests.js';
import { h1ModifiedRule } from './h1-modified.js';
import { renderedCanonicalRule } from './rendered-canonical.js';
import { renderedTitleRule } from './rendered-title.js';
import { ssrCheckRule } from './ssr-check.js';
import { titleModifiedRule } from './title-modified.js';

const PAGE = `<html><head><title>Lamps</title><link rel="canonical" href="https://shop.test/lamps"></head>
  <body><main><h1>Lamps</h1><p>${'Lamps for every room. '.repeat(20)}</p><a href="/all">All lamps</a></main></body></html>`;
const CHECK = '<html><head><title></title><script>window._cf_chl_opt={cType:"managed"}</script></head><body><div id="challenge"></div></body></html>';

const seen = (html: string, rendered: string, extra: Partial<AuditContext> = {}): AuditContext =>
  createTestContext(html, {
    url: 'https://shop.test/lamps',
    renderedHtml: rendered,
    rendered$: load(rendered),
    renderDiagnostics: {
      pageErrors: ['Error: the check stopped'],
      consoleMessages: [],
      failedRequests: [{ url: 'https://shop.test/check.js', resourceType: 'script', method: 'GET', failure: 'HTTP 403', statusCode: 403 }],
    },
    ...extra,
  });

const COMPARE = [canonicalMismatchRule, renderedCanonicalRule, renderedTitleRule, h1ModifiedRule, titleModifiedRule];

describe('a browser that was shown a bot protection page', () => {
  it.each([...COMPARE, ssrCheckRule, consoleErrorsRule, failedRequestsRule].map((rule) => [rule.id, rule] as const))('%s is not measured', async (_id, rule) => {
    expect(await rule.run(seen(PAGE, CHECK))).toMatchObject({ reason: 'could-not-verify', message: expect.stringContaining('bot protection page') });
  });

  it.each(COMPARE.map((rule) => [rule.id, rule] as const))('%s still reports what a script took away', async (_id, rule) => {
    const emptied = PAGE.replace('<title>Lamps</title>', '').replace(/<link[^>]*>/, '').replace('<h1>Lamps</h1>', '');
    expect(['warn', 'fail']).toContain((await rule.run(seen(PAGE, emptied))).status);
  });

  it("judges the site's own page that carries the service's script", async () => {
    const own = PAGE.replace('</head>', '<script>window._cf_chl_opt={}</script></head>');
    const results = await Promise.all([consoleErrorsRule, failedRequestsRule].map((rule) => rule.run(seen(PAGE, own))));
    expect(results.map(({ status }) => status)).toEqual(['fail', 'fail']);
  });
});

describe('js-ssr-check on what the server did send', () => {
  const run = (body: string) => ssrCheckRule.run(createTestContext(`<html><body>${body}<script src="/app.js"></script></body></html>`));

  it('does not call a short page with a main and a link an empty root', async () => {
    const { message, reason } = await run('<div id="__next"><main><p>Now turn your phone around.</p></main><a href="/">Home</a></div>');
    expect(message).not.toContain('empty root');
    expect(reason).toBe('needs-render');
  });

  it('says that only the content is missing when frame and heading are there', async () => {
    const { status, message } = await run('<div id="__nuxt" data-server-rendered="true"><h1>Notices</h1></div>');
    expect(status).toBe('fail');
    expect(message).toContain('frame and heading');
  });

  it('still fails an empty root', async () => {
    expect(await run('<div id="__next"></div>')).toMatchObject({ status: 'fail', message: expect.stringContaining('empty root element') });
  });
});

describe('js-console-errors on a page React draws again', () => {
  const impact = async (...pageErrors: string[]) =>
    (await consoleErrorsRule.run(createTestContext(PAGE, { renderDiagnostics: { pageErrors, consoleMessages: [], failedRequests: [] } }))).details?.['impact'];

  it('does not say that content is missing', async () => {
    expect(await impact('Error: Minified React error #418; visit https://react.dev/errors/418')).toContain('draws it again');
    expect(await impact('Error: Minified React error #418', 'TypeError: x is null')).toContain('never appear');
  });
});
