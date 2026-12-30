/**
 * What stands beside a page's content: its cookie dialog, its hidden lists,
 * and the scripts and requests that draw nothing.
 */
import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { FailedRequestInfo } from '../../types.js';
import { blockedResourcesRule } from './blocked-resources.js';
import { failedRequestsRule } from './failed-requests.js';
import { renderedContentRule } from './rendered-content.js';
import { renderedLinksRule } from './rendered-links.js';

const text = (times: number) => 'Words a visitor reads here. '.repeat(times);
const links = (count: number, name = '') => Array.from({ length: count }, (_, i) => `<a class="${name}" href="/p${i}">Page ${i}</a>`).join('');
const page = (body: string) => `<html><body>${body}</body></html>`;
const PAGE = `<main><h1>Lamps</h1><p>${text(20)}</p></main>${links(5)}`;
const rendered = (html: string) => createTestContext(page(PAGE), { rendered$: load(page(html)), renderedHtml: page(html) });

describe('js-rendered-content and js-rendered-links', () => {
  it.each([
    ['#CookieBanner', `<div id="CookieBanner">${text(200)}${links(60)}</div>`],
    ['#CybotCookiebotDialog', `<div id="CybotCookiebotDialog"><p>${text(200)}</p>${links(60)}</div>`],
    ['#onetrust-consent-sdk', `<div id="onetrust-consent-sdk">${text(200)}${links(60)}</div>`],
    ['.cookie-consent', `<section class="box cookie-consent">${text(200)}${links(60)}</section>`],
  ])('leave out the cookie dialog %s', async (_name, dialog) => {
    const context = rendered(PAGE + dialog);
    expect((await renderedContentRule.run(context)).status).toBe('pass');
    expect((await renderedLinksRule.run(context)).status).toBe('pass');
  });

  it('do not count the text of a closed list', async () => {
    expect((await renderedContentRule.run(rendered(`${PAGE}<ul style="color: red; display:none">${text(200)}</ul>`))).status).toBe('pass');
  });

  it('still warn of text and links that only a script draws', async () => {
    const context = rendered(`${PAGE}<section>${text(200)}</section><nav>${links(60)}</nav>`);
    expect((await renderedContentRule.run(context)).status).toBe('warn');
    expect((await renderedLinksRule.run(context)).status).toBe('warn');
  });

  it('do not take a box around the whole page for a dialog', async () => {
    const whole = `<div class="cookie-banner-open cookie-banner">${PAGE}<section>${text(200)}</section></div>`;
    expect((await renderedContentRule.run(rendered(whole))).status).toBe('warn');
  });

  it('count what the server hides until its script is ready as text of the HTML', async () => {
    const context = createTestContext(page(`<div style="display: none">${PAGE}</div>`), { rendered$: load(page(PAGE)), renderedHtml: page(PAGE) });
    expect((await renderedContentRule.run(context)).status).toBe('pass');
  });
});

describe('js-blocked-resources', () => {
  const run = (src: string) =>
    blockedResourcesRule.run(createTestContext(page(`<script src="${src}"></script>`), { robotsTxtContent: 'User-agent: *\nDisallow: /cdn-cgi/\nDisallow: /checkouts/\nDisallow: /js/' }));

  it('leaves out scripts that draw nothing', async () => {
    expect((await run('/cdn-cgi/scripts/5c5dd728/cloudflare-static/email-decode.min.js')).status).toBe('pass');
    expect((await run('/checkouts/internal/preloads.js?locale=en')).status).toBe('pass');
  });

  it('still names a script of the site, without claiming that the page breaks', async () => {
    const { status, details } = await run('/js/list.js');
    expect(status).toBe('warn');
    expect(details?.['impact']).toMatch(/^If one of these scripts writes content/);
  });
});

describe('js-failed-requests', () => {
  const run = (...failedRequests: Partial<FailedRequestInfo>[]) =>
    failedRequestsRule.run(
      createTestContext('<p>Text</p>', {
        renderDiagnostics: { pageErrors: [], consoleMessages: [], failedRequests: failedRequests.map((one) => ({ url: 'https://example.com/a.js', resourceType: 'script', method: 'GET', failure: 'HTTP 404', statusCode: 404, ...one })) },
      })
    );
  const refused = { resourceType: 'fetch', failure: 'HTTP 403', statusCode: 403 };

  it("does not fail for analytics sent through the site's own address", async () => {
    expect((await run({ ...refused, url: 'https://example.com/metrics/ag/g/c?v=2&tid=G-ABC123' })).status).toBe('warn');
    expect((await run({ ...refused, url: 'https://example.com/metrics/ag/g/c?v=2' })).status).toBe('fail');
  });

  it("does not fail for a file of an ad, and still fails for the site's own", async () => {
    expect((await run({ url: 'https://example.com/pagead/js/abg.js' })).status).toBe('warn');
    expect((await run({})).status).toBe('fail');
  });

  it('counts a request the browser dropped, which no part of the page waits for, as cancelled', async () => {
    const dropped = { failure: 'net::ERR_ABORTED', statusCode: undefined };
    expect(await run({ ...dropped, resourceType: 'other' })).toMatchObject({ status: 'pass', details: { cancelledCount: 1 } });
    expect((await run({ ...dropped, resourceType: 'script' })).status).toBe('fail');
  });
});
