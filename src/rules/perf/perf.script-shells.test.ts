import { describe, it, expect } from 'vitest';
import * as cheerio from 'cheerio';
import { createAuditContext, type FetchResult } from '../../crawler/fetcher.js';
import { parseHtml } from '../../pages/parse-html.js';
import type { AuditContext } from '../../types.js';
import { domSizeRule } from './dom-size.js';
import { lazyAboveFoldRule } from './lazy-above-fold.js';
import { lcpHintsRule } from './lcp-hints.js';

/** HTML that shows nothing until its scripts run says nothing of the images and elements they add */
const RULES = [lcpHintsRule, lazyAboveFoldRule, domSizeRule];
const SCRIPT = '<script src="/assets/app.js"></script>';
const SHELL = `<html><body><div id="root"></div>${SCRIPT}</body></html>`;
const page = (html: string, extra: Partial<AuditContext> = {}): AuditContext => ({
  ...createAuditContext('https://example.com/', { html, $: parseHtml(html), headers: {}, statusCode: 200, responseTime: 1 } as FetchResult),
  ...extra,
});

describe.each(RULES.map((rule) => [rule.id, rule] as const))('%s on a page scripts fill', (_, rule) => {
  it('is not measured without a render', async () => {
    for (const html of [SHELL, `<html><body><div class="wrapper"><span>Loading</span></div>${SCRIPT}</body></html>`]) {
      expect(await rule.run(page(html))).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
    }
  });

  it('still passes a page of text without images, and one that runs no script', async () => {
    const text = `<h1>Terms</h1><p>${'Words of a page. '.repeat(40)}</p>`;
    expect((await rule.run(page(`<html><body>${text}${SCRIPT}</body></html>`))).status).toBe('pass');
    expect((await rule.run(page('<html><body><h1>Closed</h1></body></html>'))).status).toBe('pass');
  });

  it('judges the shell once it is rendered', async () => {
    const dom = '<html><body><div id="root"><h1>Closed</h1></div></body></html>';
    expect((await rule.run(page(SHELL, { renderedHtml: dom, rendered$: cheerio.load(dom) }))).status).toBe('pass');
  });
});

it('perf-dom-size passes a short page with an image: it is no shell', async () => {
  const html = `<html><body><img src="/logo.png" alt=""><form><input name="email"><button>Log in</button></form>${SCRIPT}</body></html>`;
  expect((await domSizeRule.run(page(html))).status).toBe('pass');
});

describe('a shell with a fault of its own', () => {
  it('still reports too many elements, and keeps the count of a page it does not judge', async () => {
    const icons = `<html><body><div id="root"></div>${'<i></i>'.repeat(900)}${SCRIPT}</body></html>`;
    expect((await domSizeRule.run(page(icons))).status).toBe('warn');
    expect((await domSizeRule.run(page(SHELL))).details).toMatchObject({ totalNodes: 2, maxDepth: 1 });
  });

  it('still fails an image that is both lazy and high priority', async () => {
    const html = `<html><body><img src="/hero.webp" loading="lazy" fetchpriority="high">${SCRIPT}</body></html>`;
    expect((await lazyAboveFoldRule.run(page(html))).status).toBe('fail');
  });
});
