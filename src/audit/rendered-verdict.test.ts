/** A finding about the served HTML stands only if the page has it in the browser too */
import { beforeAll, describe, expect, it } from 'vitest';
import { createAuditContext } from '../crawler/fetcher.js';
import { parseHtml } from '../pages/parse-html.js';
import { loadAllRules } from '../rules/loader.js';
import { getRuleById } from '../rules/registry.js';
import type { RuleResult } from '../types.js';
import { RuleRunner } from './rule-runner.js';
import { RuleSelection } from './rule-selection.js';

beforeAll(loadAllRules);

const TEXT = `<p>${'Every lamp is made by hand in our workshop near the harbour. '.repeat(12)}</p>`;
const NAV = '<nav><a href="/lamps">Lamps</a></nav>';
const page = (body: string, { head = '', html = 'lang="en"' } = {}) => `<html ${html}><head><title>Lamps</title>${head}</head><body>${body}</body></html>`;

/** One rule's result as an audit gives it, for a page as served and as rendered */
async function audit(ruleId: string, served: string, rendered?: string, headers: Record<string, string> = {}): Promise<RuleResult> {
  const url = 'https://shop.test/lamps/desk/blue';
  const context = createAuditContext(url, { html: served, $: parseHtml(served), headers: { 'content-type': 'text/html', ...headers }, statusCode: 200, responseTime: 100 });
  if (rendered !== undefined) Object.assign(context, { renderedHtml: rendered, rendered$: parseHtml(rendered) });
  const selection = new RuleSelection({ categories: [getRuleById(ruleId)!.category], enableRules: ['*'], disableRules: [], ruleOptions: {} });
  let found: RuleResult | undefined;
  const runner = new RuleRunner(selection, {
    measureCwv: false,
    onCategoryStart: () => {},
    onCategoryComplete: () => {},
    onRuleComplete: (id, _, result) => {
      if (id === ruleId) found = result;
    },
  });
  await runner.runCategories(context, { kind: 'page', left: new Set(), onComputed: () => {} });
  return found!;
}

const PRIVACY = '<a href="/privacy-policy">Privacy policy</a>';
const FOOTER = `<footer>${PRIVACY}<a href="/about">About us</a><a href="/contact">Contact</a><a href="https://facebook.com/lamps">f</a><a href="https://instagram.com/lamps">i</a><a href="https://linkedin.com/company/lamps">l</a></footer>`;

describe('what a script puts on the page', () => {
  it.each<[string, string, string]>([
    ['eeat-privacy-policy', page(TEXT), page(TEXT + FOOTER)],
    ['eeat-about-page', page(TEXT), page(TEXT + FOOTER)],
    ['eeat-contact-page', page(TEXT), page(TEXT + FOOTER)],
    ['social-profiles', page(TEXT), page(TEXT + FOOTER)],
    ['links-internal-present', page(TEXT), page(NAV + TEXT)],
    ['links-dead-end-pages', page(TEXT), page(NAV + TEXT)],
    ['i18n-lang-attribute', page(TEXT, { html: '' }), page(TEXT)],
    ['content-heading-hierarchy', page(`<main><h3>Desk lamps</h3>${TEXT}</main>`), page(`<main><h1>Lamps</h1>${TEXT}</main>`)],
    ['content-hidden-text', page(`<div style="display:none">${TEXT}</div><p>Loading</p>`), page(`<div>${TEXT}</div><p>Loading</p>`)],
    ['images-alt-present', page(`${TEXT}<img src="/a.jpg" width="400" height="300">`), page(`${TEXT}<img src="/a.jpg" alt="A blue desk lamp" width="400" height="300">`)],
    ['images-alt-quality', page(`${TEXT}<img src="/a.jpg" alt="image" width="400" height="300">`), page(`${TEXT}<img src="/a.jpg" alt="A blue desk lamp" width="400" height="300">`)],
    ['images-figure-captions', page(`${TEXT}<figure><img src="/a.jpg" alt=""></figure>`), page(`${TEXT}<figure><img src="/a.jpg" alt="A blue desk lamp"></figure>`)],
    ['a11y-main-landmark', page(TEXT), page(`<main>${TEXT}</main>`)],
    ['a11y-landmark-regions', page(TEXT), page(`<header>Lamps</header>${NAV}<main>${TEXT}</main>${FOOTER}`)],
    ['a11y-aria-labels', page(`${TEXT}<a href="/cart"><svg></svg></a>`), page(`${TEXT}<a href="/cart" aria-label="Cart"><svg></svg></a>`)],
    ['a11y-form-labels', page(`${TEXT}<form><input type="text"></form>`), page(`${TEXT}<form><input type="text" aria-label="Your name"></form>`)],
    ['a11y-link-text', page(`${TEXT}<a href="/lamps">click here</a>`), page(`${TEXT}<a href="/lamps">All desk lamps</a>`)],
    ['a11y-table-caption', page(`${TEXT}<table><tr><th>Lamp</th><th>Price</th></tr><tr><td>Blue</td><td>20</td></tr></table>`), page(`${TEXT}<table><caption>Prices</caption><tr><th>Lamp</th><th>Price</th></tr><tr><td>Blue</td><td>20</td></tr></table>`)],
  ])('is no longer missing: %s', async (ruleId, served, rendered) => {
    const without = await audit(ruleId, served);
    expect(['warn', 'fail']).toContain(without.status);
    // The same finding when the browser shows the same page
    const { details: _, ...same } = await audit(ruleId, served, served);
    expect(without).toMatchObject(same);
    expect(await audit(ruleId, served, rendered)).toMatchObject({
      status: 'pass',
      message: expect.stringMatching(/^Once JavaScript has run: /),
      details: { servedHtml: { status: without.status, message: without.message } },
    });
  });

  it('passes a skip link a script added', async () => {
    const links = Array.from({ length: 30 }, (_, i) => `<a href="/lamps/${i}">Lamp ${i}</a>`).join('');
    const body = `<header><nav>${links}</nav></header><main id="content"><h1>Lamps</h1>${TEXT}</main>`;
    expect(['warn', 'fail']).toContain((await audit('a11y-skip-link', page(body), page(body))).status);
    expect((await audit('a11y-skip-link', page(body), page(`<a href="#content">Skip to content</a>${body}`))).status).toBe('pass');
  });
});

describe('structured data only a script writes', () => {
  const crumbs = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: ['Lamps', 'Desk'].map((name, i) => ({ '@type': 'ListItem', position: i + 1, name, item: `https://shop.test/${name}` })) };
  const withData = page(TEXT, { head: `<script type="application/ld+json">${JSON.stringify(crumbs)}</script>` });

  it.each(['schema-present', 'schema-breadcrumb'])('still warns, and says where it is: %s', async (ruleId) => {
    const result = await audit(ruleId, page(TEXT), withData);
    expect(result).toMatchObject({ status: 'warn', message: expect.stringMatching(/^Only once JavaScript has run: .+ The HTML the server sends: /), details: { onlyWithJavaScript: true } });
    expect((await audit(ruleId, page(TEXT), page(TEXT))).message).not.toMatch(/JavaScript/);
    expect((await audit(ruleId, withData, withData)).status).toBe('pass');
  });
});

describe('a render that proves nothing', () => {
  const privacy = (rendered: string, served = page(TEXT), headers?: Record<string, string>) => audit('eeat-privacy-policy', served, rendered, headers);

  it('is one where only the cookie dialog holds the link', async () => {
    const dialog = `<div id="cookie-banner"><p>We use cookies.</p>${PRIVACY}</div>`;
    expect(await privacy(page(TEXT + dialog))).toMatchObject({ status: 'warn', message: expect.stringMatching(/^No privacy policy/) });
    expect((await privacy(page(TEXT + dialog + FOOTER))).status).toBe('pass');
  });

  it('is one where only the notice of a captcha links a policy', async () => {
    const notice = '<footer><p>Protected by a captcha: <a href="https://policies.google.com/privacy">Privacy</a></p></footer>';
    expect((await privacy(page(TEXT + notice))).status).toBe('warn');
  });

  it.each(['aria-hidden="true"', 'inert'])('is one with the page behind an open dialog: %s', async (attribute) => {
    const image = `${TEXT}<img src="/a.jpg" width="400" height="300">`;
    const rendered = page(`<div ${attribute}>${image}</div><div role="dialog"><p>Choose your country</p></div>`);
    expect((await audit('images-alt-present', page(image), rendered)).status).toBe('fail');
  });

  it.each([
    ['hidden', 'class="answer" hidden'],
    ['display: none', 'class="answer" style="height: 0px; display: none;"'],
    ['aria-hidden', 'class="answer closed" aria-hidden="true"'],
    ['a class name', 'class="answer hidden"'],
  ])('is one where a script only closed the part with the fault: %s', async (_, closed) => {
    const menus = (attributes: string) =>
      page(`<nav aria-label="Main"><a href="/a">Lamps</a></nav><main>${TEXT}<div class="answer" hidden><p>Closed from the start</p></div><div ${attributes}><p>For prices, <a href="/prices">click here</a>.</p></div></main>`);
    expect((await audit('a11y-link-text', menus('class="answer"'), menus(closed))).status).toBe('warn');
  });

  it('is one where a script only made the part with the fault invisible', async () => {
    const menus = (attributes: string) =>
      page(`<header><nav aria-label="Main"><a href="/a">Lamps</a></nav></header><main>${TEXT}<div class="menu"${attributes}><nav><a href="/b">Desk lamps</a></nav></div></main><footer>Lamps</footer>`);
    expect((await audit('a11y-landmark-regions', menus(''), menus(' style="visibility: hidden"'))).status).toBe('warn');
  });

  it('counts where the part was closed in the served HTML too', async () => {
    const closed = '<div class="answer" hidden><a href="/prices">click here</a></div>';
    const link = (text: string) => page(`${TEXT}<p>For prices, <a href="/prices">${text}</a>.</p>${closed}`);
    expect((await audit('a11y-link-text', link('click here'), link('see the price list'))).status).toBe('pass');
  });

  it('is one that only seems to need no skip link', async () => {
    const links = Array.from({ length: 30 }, (_, i) => `<a href="/lamps/${i}">Lamp ${i}</a>`).join('');
    const result = await audit('a11y-skip-link', page(`<nav>${links}</nav><main>${TEXT}</main>`), page(`<main>${TEXT}</main>`));
    expect(result.status).toBe('warn');
  });

  it('is one with a new fault in the cookie dialog', async () => {
    const served = page(`${TEXT}<a href="/cart"><svg></svg></a>`);
    const dialog = '<div id="cookie-banner"><a href="/cookies"><svg></svg></a></div>';
    expect((await audit('a11y-aria-labels', served, page(TEXT + dialog))).status).toBe('warn');
  });

  it.each<[string, string, string?, Record<string, string>?]>([
    ['empty', page('<a href="/privacy-policy"></a>'), page('<div id="app"></div>')],
    ['less than half of the page', page(`<p>Lamps</p>${FOOTER}`)],
    ['the page a slow refresh leads to', page(TEXT + FOOTER), page(TEXT, { head: '<meta http-equiv="refresh" content="5; url=/other">' })],
    ['an error', page(`<h1>Page not found</h1>${FOOTER}`), page('<p>Lamps</p>')],
    ['the page a refresh leads to', page(TEXT + FOOTER), page(TEXT, { head: '<meta http-equiv="refresh" content="0; url=/other">' })],
    ['the page a script leads to', page(TEXT + FOOTER), page(`${TEXT}<script>window.location.href = '/other';</script>`)],
  ])('is %s', async (_, rendered, served, headers) => {
    expect((await privacy(rendered, served, headers)).status).not.toBe('pass');
  });
});

it('asks no other rule again: what the server sends is what they judge', async () => {
  const image = (attributes: string) => page(`${TEXT}<img src="/a.jpg" alt="A lamp" ${attributes}>`);
  const served = await audit('images-dimensions', image(''));
  expect(served.status).not.toBe('pass');
  expect(await audit('images-dimensions', image(''), image('width="400" height="300"'))).toEqual(served);
});
